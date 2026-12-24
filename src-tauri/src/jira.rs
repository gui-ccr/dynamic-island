//! Jira Cloud: minhas tarefas, quadros, mover cartão, responsável e comentário.
//!
//! Entra com e-mail + token de API da própria pessoa, então vale a permissão que ela já tem no
//! Jira. O token fica criptografado (secrets.rs), nunca volta para a interface e só é enviado
//! para o endereço *.atlassian.net escolhido.

use crate::secrets;
use reqwest::blocking::{Client, RequestBuilder};
use reqwest::redirect::Policy;
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

const FIELDS: &str = "summary,status,assignee,priority,issuetype,updated,duedate,project,parent,subtasks";
/// Quadros enormes: acima disto a ilha avisa que não mostrou tudo.
const MAX_ISSUES: usize = 500;
type Reply = Result<Value, String>;

fn client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        // Sem seguir redirecionamentos: a senha não pode ir parar em outro endereço.
        Client::builder().user_agent("dynamic-island").timeout(Duration::from_secs(25)).redirect(Policy::none()).build().expect("cliente HTTP")
    })
}

/// "empresa", "empresa.atlassian.net" ou um link copiado do Jira -> "empresa.atlassian.net".
fn site_of(raw: &str) -> Option<String> {
    let raw = raw.trim().to_lowercase();
    let host = raw.trim_start_matches("https://").trim_start_matches("http://").split(['/', '?', '#']).next()?;
    let name = host.strip_suffix(".atlassian.net").unwrap_or(host);
    let ok = !name.is_empty() && name.len() <= 63 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| format!("{name}.atlassian.net"))
}

/// PROJ-123: entra no caminho do endereço, então nada além disso passa.
fn is_key(key: &str) -> bool {
    key.split_once('-').is_some_and(|(p, n)| {
        !p.is_empty() && !n.is_empty() && key.len() < 40 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && n.chars().all(|c| c.is_ascii_digit())
    })
}

fn checked(key: &str) -> Result<&str, String> {
    is_key(key).then_some(key).ok_or_else(|| "Tarefa inválida.".into())
}

struct Api {
    base: String,
    email: String,
    token: String,
}

fn list(value: &Value, pointer: &str) -> Vec<Value> {
    value.pointer(pointer).and_then(Value::as_array).cloned().unwrap_or_default()
}

fn explain(status: u16, body: &Value) -> String {
    let mut said: Vec<String> = list(body, "/errorMessages").iter().filter_map(|m| m.as_str().map(String::from)).collect();
    if let Some(fields) = body.get("errors").and_then(Value::as_object) {
        said.extend(fields.values().filter_map(|m| m.as_str().map(String::from)));
    }
    let said: String = said.join(" ").chars().take(220).collect();
    match status {
        401 => "O Jira não aceitou o e-mail ou o token. Ele pode ter vencido.".into(),
        403 => format!("Sua conta não tem permissão para isso no Jira. {said}").trim().into(),
        404 => "O Jira não encontrou isso, ou sua conta não tem acesso.".into(),
        429 => "O Jira pediu para esperar um pouco. Tente de novo em um minuto.".into(),
        300..=399 => "Endereço do Jira não encontrado. Confira o nome do site.".into(),
        _ if !said.is_empty() => format!("O Jira recusou: {said}"),
        _ => format!("O Jira respondeu com erro {status}."),
    }
}

impl Api {
    fn saved() -> Result<Api, String> {
        let (site, email, token) = (secrets::get("jiraSite"), secrets::get("jiraEmail"), secrets::get("jiraToken"));
        match site_of(&site) {
            Some(site) if !token.is_empty() => Ok(Api { base: format!("https://{site}"), email, token }),
            _ => Err("Jira não conectado.".into()),
        }
    }

    fn send(&self, request: RequestBuilder) -> Reply {
        let reply = request.basic_auth(&self.email, Some(&self.token)).header("Accept", "application/json").send().map_err(|e| {
            // A mensagem do reqwest traz o endereço: não vai para a tela.
            if e.is_timeout() { "O Jira demorou demais para responder." } else { "Não consegui falar com o Jira. Confira a internet e o nome do site." }.to_string()
        })?;
        let status = reply.status();
        let body = reply.text().ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
        if status.is_success() {
            Ok(body)
        } else {
            Err(explain(status.as_u16(), &body))
        }
    }

    fn get(&self, path: &str, query: &[(&str, &str)]) -> Reply {
        self.send(client().get(format!("{}{path}", self.base)).query(query))
    }

    fn myself(&self) -> Reply {
        let me = self.get("/rest/api/3/myself", &[])?;
        match me.get("accountId").and_then(Value::as_str) {
            Some(id) => Ok(json!({ "id": id, "name": me.get("displayName"), "photo": me.pointer("/avatarUrls/48x48") })),
            None => Err("Este endereço não respondeu como um Jira.".into()),
        }
    }

    fn mine(&self) -> Reply {
        let body = json!({
            "jql": "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
            "fields": FIELDS.split(',').collect::<Vec<_>>(),
            "maxResults": 100,
        });
        let page = self.send(client().post(format!("{}/rest/api/3/search/jql", self.base)).json(&body))?;
        Ok(json!({ "issues": list(&page, "/issues").iter().map(slim).collect::<Vec<_>>(), "more": page.get("nextPageToken").is_some_and(|t| !t.is_null()) }))
    }

    fn boards(&self) -> Reply {
        let mut all = vec![];
        // 10 páginas de 50: 500 quadros.
        for page in 0..10 {
            let start = (page * 50).to_string();
            let reply = self.get("/rest/agile/1.0/board", &[("startAt", &start), ("maxResults", "50")])?;
            let values = list(&reply, "/values");
            let last = reply.get("isLast").and_then(Value::as_bool).unwrap_or(true) || values.is_empty();
            all.extend(values.iter().map(|b| json!({ "id": b.get("id"), "name": b.get("name"), "type": b.get("type"), "project": b.pointer("/location/projectKey") })));
            if last {
                break;
            }
        }
        Ok(Value::Array(all))
    }

    /// Segue o nextPageToken até acabar ou bater no limite. Devolve se sobrou coisa.
    fn issues(&self, path: &str, jql: &str, into: &mut Vec<Value>) -> Result<bool, String> {
        let mut token = String::new();
        loop {
            let mut query = vec![("maxResults", "100"), ("fields", FIELDS)];
            if !jql.is_empty() {
                query.push(("jql", jql));
            }
            if !token.is_empty() {
                query.push(("nextPageToken", token.as_str()));
            }
            let page = self.get(path, &query)?;
            for issue in list(&page, "/issues") {
                // Uma tarefa pode estar em dois sprints ativos.
                if !into.iter().any(|i| i["key"] == issue["key"]) {
                    into.push(slim(&issue));
                }
            }
            let next = page.get("nextPageToken").and_then(Value::as_str).unwrap_or_default().to_string();
            if next.is_empty() || next == token {
                return Ok(false);
            }
            if into.len() >= MAX_ISSUES {
                return Ok(true);
            }
            token = next;
        }
    }

    fn board(&self, id: u64) -> Reply {
        let config = self.get(&format!("/rest/agile/1.0/board/{id}/configuration"), &[])?;
        let kind = config.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
        let columns: Vec<Value> = list(&config, "/columnConfig/columns")
            .iter()
            .map(|c| json!({ "name": c.get("name"), "statuses": list(c, "/statuses").iter().filter_map(|s| s.get("id").cloned()).collect::<Vec<_>>(), "max": c.get("max") }))
            .collect();
        // Kanban não tem sprint: a consulta dá erro, e isso é esperado. No scrum o erro é de verdade.
        let sprints = match self.get(&format!("/rest/agile/1.0/board/{id}/sprint"), &[("state", "active")]) {
            Ok(page) => list(&page, "/values"),
            Err(error) if kind == "scrum" => return Err(error),
            Err(_) => vec![],
        };
        let mut issues = vec![];
        let mut more = false;
        for sprint in sprints.iter().filter_map(|s| s.get("id").and_then(Value::as_u64)) {
            more |= self.issues(&format!("/rest/software/1.0/board/{id}/sprint/{sprint}/issue"), "", &mut issues)?;
        }
        if sprints.is_empty() && kind != "scrum" {
            more = self.issues(&format!("/rest/software/1.0/board/{id}/issue"), "statusCategory != Done OR updated >= -14d", &mut issues)?;
        }
        Ok(json!({
            "id": id, "name": config.get("name"), "type": kind, "columns": columns, "issues": issues, "more": more,
            "sprints": sprints.iter().map(|s| json!({ "name": s.get("name"), "end": s.get("endDate"), "goal": s.get("goal") })).collect::<Vec<_>>(),
        }))
    }

    fn issue(&self, key: &str) -> Reply {
        let key = checked(key)?;
        let path = format!("/rest/api/3/issue/{key}");
        let fields = format!("{FIELDS},description");
        let steps = format!("{path}/transitions");
        let notes = format!("{path}/comment");
        // `parent` vale para as subtarefas e para o que está dentro de um épico.
        let below = json!({ "jql": format!("parent = {key} ORDER BY created ASC"), "fields": FIELDS.split(',').collect::<Vec<_>>(), "maxResults": 100 });
        // Quatro consultas independentes ao mesmo tempo.
        let (issue, steps, notes, below) = std::thread::scope(|s| {
            let a = s.spawn(|| self.get(&path, &[("fields", &fields)]));
            let b = s.spawn(|| self.get(&steps, &[("expand", "transitions.fields")]));
            let c = s.spawn(|| self.get(&notes, &[("orderBy", "-created"), ("maxResults", "5")]));
            let d = s.spawn(|| self.send(client().post(format!("{}/rest/api/3/search/jql", self.base)).json(&below)));
            let lost = |_| Err("Falha ao consultar o Jira.".to_string());
            (a.join().unwrap_or_else(lost), b.join().unwrap_or_else(lost), c.join().unwrap_or_else(lost), d.join().unwrap_or_else(lost))
        });
        let issue = issue?;
        let mut out = slim(&issue);
        out["description"] = issue.pointer("/fields/description").cloned().unwrap_or(Value::Null);
        // null = não deu para carregar (a tela avisa); vazio = não tem.
        out["children"] = below.map(|b| Value::Array(list(&b, "/issues").iter().map(slim).collect())).unwrap_or(Value::Null);
        out["steps"] = steps.map(|s| Value::Array(list(&s, "/transitions").iter().map(step).collect())).unwrap_or_else(|_| json!([]));
        out["comments"] = notes
            .map(|n| Value::Array(list(&n, "/comments").iter().map(|c| json!({ "author": c.pointer("/author/displayName"), "authorId": c.pointer("/author/accountId"), "photo": c.pointer("/author/avatarUrls/48x48"), "at": c.get("created"), "body": c.get("body") })).collect()))
            .unwrap_or_else(|_| json!([]));
        Ok(out)
    }

    fn steps(&self, key: &str) -> Reply {
        let reply = self.get(&format!("/rest/api/3/issue/{}/transitions", checked(key)?), &[("expand", "transitions.fields")])?;
        Ok(Value::Array(list(&reply, "/transitions").iter().map(step).collect()))
    }

    fn advance(&self, key: &str, step: &str) -> Reply {
        if step.is_empty() || !step.chars().all(|c| c.is_ascii_digit()) {
            return Err("Mudança inválida.".into());
        }
        self.send(client().post(format!("{}/rest/api/3/issue/{}/transitions", self.base, checked(key)?)).json(&json!({ "transition": { "id": step } })))
    }

    fn people(&self, key: &str, name: &str) -> Reply {
        let found = self.get("/rest/api/3/user/assignable/search", &[("issueKey", checked(key)?), ("query", name), ("maxResults", "50")])?;
        let people = found.as_array().cloned().unwrap_or_default();
        Ok(Value::Array(
            people
                .iter()
                .filter(|p| p.get("active") != Some(&json!(false)) && p.get("accountType").and_then(Value::as_str).unwrap_or("atlassian") == "atlassian")
                .map(|p| json!({ "id": p.get("accountId"), "name": p.get("displayName"), "photo": p.pointer("/avatarUrls/48x48") }))
                .collect(),
        ))
    }

    fn assign(&self, key: &str, person: Option<&str>) -> Reply {
        self.send(client().put(format!("{}/rest/api/3/issue/{}/assignee", self.base, checked(key)?)).json(&json!({ "accountId": person })))
    }

    fn comment(&self, key: &str, text: &str) -> Reply {
        let text = text.trim();
        if text.is_empty() {
            return Err("Escreva o comentário.".into());
        }
        let body = json!({ "body": { "type": "doc", "version": 1, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] } });
        self.send(client().post(format!("{}/rest/api/3/issue/{}/comment", self.base, checked(key)?)).json(&body))
    }
}

/// Onde a Atlassian guarda as fotos de perfil (o Gravatar e o wp.com são o padrão dela).
fn photo_host(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && url.port().is_none() && ["atl-paas.net", "atlassian.net", "atlassian.com", "gravatar.com", "wp.com"].iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// Baixa a foto sem mandar o token, e a devolve pronta para a tela.
fn photo(raw: &str) -> Result<String, String> {
    use base64::Engine;
    use std::io::Read;
    const MAX: u64 = 1024 * 1024;
    static CLIENT: OnceLock<Client> = OnceLock::new();
    let client = CLIENT.get_or_init(|| {
        let policy = Policy::custom(|a| if a.previous().len() < 5 && photo_host(a.url()) { a.follow() } else { a.stop() });
        Client::builder().user_agent("dynamic-island").timeout(Duration::from_secs(15)).redirect(policy).build().expect("cliente HTTP")
    });
    let url = reqwest::Url::parse(raw).ok().filter(photo_host).ok_or("Foto de endereço desconhecido.")?;
    let reply = client.get(url).send().and_then(|r| r.error_for_status()).map_err(|_| "Foto indisponível.")?;
    let kind = reply.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().split(';').next().unwrap_or_default().trim().to_lowercase();
    if !matches!(kind.as_str(), "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml") {
        return Err("Foto em formato desconhecido.".into());
    }
    let mut bytes = vec![];
    reply.take(MAX + 1).read_to_end(&mut bytes).map_err(|_| "Foto indisponível.")?;
    if bytes.is_empty() || bytes.len() as u64 > MAX {
        return Err("Foto grande demais.".into());
    }
    Ok(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Só o que a tela usa.
fn slim(issue: &Value) -> Value {
    let f = |p: &str| issue.pointer(&format!("/fields/{p}")).cloned().unwrap_or(Value::Null);
    let subs = list(issue, "/fields/subtasks");
    let done = subs.iter().filter(|s| s.pointer("/fields/status/statusCategory/key").and_then(Value::as_str) == Some("done")).count();
    json!({
        "key": issue.get("key"), "title": f("summary"), "statusId": f("status/id"), "status": f("status/name"), "stage": f("status/statusCategory/key"),
        "who": f("assignee/displayName"), "whoId": f("assignee/accountId"), "photo": f("assignee/avatarUrls/48x48"), "priority": f("priority/name"), "kind": f("issuetype/name"),
        "updated": f("updated"), "due": f("duedate"), "project": f("project/name"), "parent": f("parent/fields/summary"), "parentKey": f("parent/key"),
        "isSub": f("issuetype/subtask"), "subs": subs.len(), "subsDone": done,
    })
}

fn step(t: &Value) -> Value {
    // Campo obrigatório sem valor padrão: só dá para preencher na tela do Jira.
    let asks = t.get("fields").and_then(Value::as_object).is_some_and(|f| {
        f.values().any(|x| x.get("required") == Some(&json!(true)) && x.get("hasDefaultValue") != Some(&json!(true)))
    });
    json!({ "id": t.get("id"), "name": t.get("name"), "toId": t.pointer("/to/id"), "to": t.pointer("/to/name"), "asks": asks })
}

// ------------------------------------------------------------------ Comandos

#[tauri::command(async)]
pub fn jira_connect(site: String, email: String, token: String) -> Reply {
    let site = site_of(&site).ok_or("Confira o site. Exemplo: minhaempresa.atlassian.net")?;
    let (email, token) = (email.trim().to_string(), token.trim().to_string());
    if !email.contains('@') || token.is_empty() {
        return Err("Preencha o e-mail e o token.".into());
    }
    let api = Api { base: format!("https://{site}"), email, token };
    let me = api.myself()?;
    secrets::set("jiraSite", &site);
    secrets::set("jiraEmail", &api.email);
    secrets::set("jiraToken", &api.token);
    Ok(json!({ "site": site, "me": me }))
}

#[tauri::command(async)]
pub fn jira_disconnect() {
    for name in ["jiraSite", "jiraEmail", "jiraToken"] {
        secrets::set(name, "");
    }
}

/// `null` quando não há conta conectada (não consulta a internet).
#[tauri::command(async)]
pub fn jira_site() -> Option<String> {
    Api::saved().ok().map(|a| a.base.trim_start_matches("https://").to_string())
}

#[tauri::command(async)]
pub fn jira_me() -> Reply {
    Api::saved()?.myself()
}

#[tauri::command(async)]
pub fn jira_mine() -> Reply {
    Api::saved()?.mine()
}

#[tauri::command(async)]
pub fn jira_boards() -> Reply {
    Api::saved()?.boards()
}

#[tauri::command(async)]
pub fn jira_board(id: u64) -> Reply {
    Api::saved()?.board(id)
}

#[tauri::command(async)]
pub fn jira_issue(key: String) -> Reply {
    Api::saved()?.issue(&key)
}

#[tauri::command(async)]
pub fn jira_steps(key: String) -> Reply {
    Api::saved()?.steps(&key)
}

#[tauri::command(async)]
pub fn jira_advance(key: String, step: String) -> Reply {
    Api::saved()?.advance(&key, &step)
}

#[tauri::command(async)]
pub fn jira_people(key: String, name: String) -> Reply {
    Api::saved()?.people(&key, &name)
}

#[tauri::command(async)]
pub fn jira_assign(key: String, person: Option<String>) -> Reply {
    Api::saved()?.assign(&key, person.as_deref())
}

#[tauri::command(async)]
pub fn jira_comment(key: String, text: String) -> Reply {
    Api::saved()?.comment(&key, &text)
}

#[tauri::command(async)]
pub fn jira_photo(url: String) -> Result<String, String> {
    photo(&url)
}

/// Abre a tarefa no navegador.
#[tauri::command(async)]
pub fn jira_open(key: String) -> Result<(), String> {
    let api = Api::saved()?;
    crate::win::open(&format!("{}/browse/{}", api.base, checked(&key)?));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn aceita_so_sites_do_jira() {
        for raw in ["empresa", "empresa.atlassian.net", " https://Empresa.atlassian.net/jira/software/projects/X?a=1 "] {
            assert_eq!(site_of(raw).as_deref(), Some("empresa.atlassian.net"), "{raw}");
        }
        for raw in ["", "evil.com", "a.b.atlassian.net", "x@evil.com", "evil.com/.atlassian.net", "empresa.atlassian.net:81", "empresa.atlassian.net.evil.com"] {
            assert_eq!(site_of(raw), None, "{raw}");
        }
    }

    #[test]
    fn chave_nao_vira_caminho() {
        assert!(is_key("PROJ-12") && is_key("A_B2-1"));
        assert!(!is_key("../x-1") && !is_key("PROJ-1/comment") && !is_key("PROJ") && !is_key("-1") && !is_key("P-1?x"));
    }

    #[test]
    fn foto_so_de_endereco_conhecido() {
        let ok = |u: &str| photo_host(&reqwest::Url::parse(u).unwrap());
        assert!(ok("https://secure.gravatar.com/avatar/x") && ok("https://avatar-management--avatars.us-west-2.prod.public.atl-paas.net/a/48"));
        assert!(!ok("http://secure.gravatar.com/x") && !ok("https://evilgravatar.com/x") && !ok("https://gravatar.com.evil.com/x") && !ok("https://127.0.0.1/x"));
    }

    /// Servidor de mentira com o formato da documentação; devolve a Api e o que foi pedido.
    fn fake(kind: &'static str) -> (Api, Arc<Mutex<Vec<String>>>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.server_addr().to_ip().unwrap());
        let seen = Arc::new(Mutex::new(vec![]));
        let log = seen.clone();
        std::thread::spawn(move || {
            for mut request in server.incoming_requests() {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);
                let url = request.url().to_string();
                let auth = request.headers().iter().any(|h| h.field.equiv("Authorization") && h.value.as_str() == "Basic YUBiLmM6dA==");
                log.lock().unwrap().push(format!("{} {url} {body}", request.method()));
                let issue = |n: u32| json!({ "key": format!("P-{n}"), "fields": { "summary": "T", "status": { "id": "3", "name": "Fazendo", "statusCategory": { "key": "indeterminate" } }, "assignee": null } });
                let (code, reply) = if !auth {
                    (401, json!({}))
                } else if url.contains("/configuration") {
                    (200, json!({ "name": "Quadro", "type": kind, "columnConfig": { "columns": [{ "name": "Fazendo", "statuses": [{ "id": "3" }] }] } }))
                } else if url.contains("/sprint?") {
                    if kind == "scrum" { (200, json!({ "values": [{ "id": 7, "name": "Sprint 7" }] })) } else { (400, json!({ "errorMessages": ["sem sprint"] })) }
                } else if url.contains("nextPageToken=abc") {
                    (200, json!({ "issues": [issue(2), issue(3)] }))
                } else if url.starts_with("/rest/software/1.0/board/5/") {
                    (200, json!({ "issues": [issue(1), issue(2)], "nextPageToken": "abc" }))
                } else if url.starts_with("/rest/api/3/search/jql") {
                    (200, json!({ "issues": [issue(8), issue(9)] }))
                } else if url.starts_with("/rest/api/3/issue/P-1?") {
                    let sub = |stage: &str| json!({ "key": "P-8", "fields": { "status": { "statusCategory": { "key": stage } } } });
                    let mut one = issue(1);
                    one["fields"]["subtasks"] = json!([sub("done"), sub("new")]);
                    one["fields"]["parent"] = json!({ "key": "P-0", "fields": { "summary": "Épico" } });
                    (200, one)
                } else if url.contains("/transitions?") {
                    (200, json!({ "transitions": [{ "id": "11", "name": "Concluir", "to": { "id": "4", "name": "Feito" }, "fields": { "resolution": { "required": true, "hasDefaultValue": false } } }] }))
                } else if url.contains("/transitions") {
                    (204, Value::Null)
                } else if url.contains("/assignee") {
                    (403, json!({ "errorMessages": ["Sem permissão X"] }))
                } else {
                    (404, json!({}))
                };
                let text = if code == 204 { String::new() } else { reply.to_string() };
                let _ = request.respond(tiny_http::Response::from_string(text).with_status_code(code));
            }
        });
        (Api { base, email: "a@b.c".into(), token: "t".into() }, seen)
    }

    #[test]
    fn quadro_scrum_junta_paginas_do_sprint() {
        let (api, seen) = fake("scrum");
        let board = api.board(5).unwrap();
        let keys: Vec<_> = board["issues"].as_array().unwrap().iter().map(|i| i["key"].as_str().unwrap()).collect();
        assert_eq!(keys, ["P-1", "P-2", "P-3"]);
        assert_eq!((&board["more"], &board["issues"][0]["statusId"], &board["columns"][0]["statuses"][0]), (&json!(false), &json!("3"), &json!("3")));
        assert!(seen.lock().unwrap().iter().any(|r| r.contains("/rest/software/1.0/board/5/sprint/7/issue")));
    }

    #[test]
    fn tarefa_traz_as_subtarefas() {
        let (api, seen) = fake("scrum");
        let one = api.issue("P-1").unwrap();
        let keys: Vec<_> = one["children"].as_array().unwrap().iter().map(|i| i["key"].as_str().unwrap()).collect();
        assert_eq!(keys, ["P-8", "P-9"]);
        assert_eq!((&one["subs"], &one["subsDone"], &one["parentKey"]), (&json!(2), &json!(1), &json!("P-0")));
        assert!(seen.lock().unwrap().iter().any(|r| r.contains("parent = P-1 ORDER BY")));
    }

    #[test]
    fn quadro_kanban_funciona_sem_sprint() {
        let (api, seen) = fake("kanban");
        assert_eq!(api.board(5).unwrap()["issues"].as_array().unwrap().len(), 3);
        assert!(seen.lock().unwrap().iter().any(|r| r.contains("/rest/software/1.0/board/5/issue?") && r.contains("statusCategory")));
    }

    #[test]
    fn mover_responsavel_e_erros() {
        let (api, seen) = fake("kanban");
        assert_eq!(api.steps("P-1").unwrap()[0], json!({ "id": "11", "name": "Concluir", "toId": "4", "to": "Feito", "asks": true }));
        api.advance("P-1", "11").unwrap();
        assert!(seen.lock().unwrap().iter().any(|r| r == r#"POST /rest/api/3/issue/P-1/transitions {"transition":{"id":"11"}}"#));
        assert!(api.assign("P-1", None).unwrap_err().contains("permissão X"));
        assert!(seen.lock().unwrap().last().unwrap().ends_with(r#"{"accountId":null}"#));
        assert!(api.advance("../P-1", "11").is_err() && api.advance("P-1", "1/x").is_err());
        let wrong = Api { token: "x".into(), ..api };
        assert!(wrong.myself().unwrap_err().contains("token"));
    }
}
