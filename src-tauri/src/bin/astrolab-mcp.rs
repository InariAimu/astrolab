fn main() -> std::io::Result<()> {
    use bridge::{dispatch, read_frame};
    const REQUEST_LIMIT: u64 = 1024 * 1024;
    use serde_json::json;
    use std::io::{self, Write};

    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    while let Some(line) = read_frame(&mut stdin, REQUEST_LIMIT)? {
        let response = match serde_json::from_slice(&line) {
            Ok(request) => dispatch(request),
            Err(_) => Some(json!({"jsonrpc": "2.0", "id": null, "error": {
                "code": -32700, "message": "Invalid JSON"
            }})),
        };
        if let Some(response) = response {
            serde_json::to_writer(&mut stdout, &response)?;
            stdout.write_all(b"\n")?;
            stdout.flush()?;
        }
    }
    Ok(())
}

mod bridge {
    use serde_json::{json, Value};
    use std::io::{self, BufRead, Read};
    const LEGACY_PROTOCOL: &str = "2025-11-25";
    const MODERN_PROTOCOL: &str = "2026-07-28";
    const LEGACY_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", LEGACY_PROTOCOL];

    pub fn read_frame(reader: &mut impl BufRead, limit: u64) -> io::Result<Option<Vec<u8>>> {
        let mut line = vec![];
        if (&mut *reader)
            .take(limit + 1)
            .read_until(b'\n', &mut line)?
            == 0
        {
            return Ok(None);
        }
        if line.len() as u64 > limit || line.last() != Some(&b'\n') {
            return Err(io::Error::other(
                "MCP message is too large or missing a newline",
            ));
        }
        Ok(Some(line))
    }

    use astrolab::agent::{forward, tools};
    pub fn dispatch(request: Value) -> Option<Value> {
        let method = request["method"].as_str();
        let id = request.get("id").cloned();
        if request["jsonrpc"] != "2.0" || method.is_none() {
            return Some(error(
                id.unwrap_or(Value::Null),
                -32600,
                "Invalid JSON-RPC request",
            ));
        }
        let id = id?;
        let params = &request["params"];
        let method = method.unwrap();
        let version = params["_meta"]["io.modelcontextprotocol/protocolVersion"].as_str();
        if let Some(requested) = version.filter(|v| *v != MODERN_PROTOCOL) {
            return Some(json!({"jsonrpc": "2.0", "id": id, "error": {
                "code": -32022, "message": "Unsupported protocol version",
                "data": {"requested": requested, "supported": [MODERN_PROTOCOL, LEGACY_PROTOCOL]}
            }}));
        }
        let modern = version.is_some() || method == "server/discover";
        let mut result = match method {
            "initialize" => {
                let version = params["protocolVersion"]
                    .as_str()
                    .unwrap_or(LEGACY_PROTOCOL);
                let negotiated = if LEGACY_VERSIONS.contains(&version) {
                    version
                } else {
                    LEGACY_PROTOCOL
                };
                json!({"protocolVersion": negotiated, "capabilities": {"tools": {}},
                    "serverInfo": {"name": "astrolab", "version": env!("CARGO_PKG_VERSION")}})
            }
            "server/discover" => json!({"supportedVersions": [MODERN_PROTOCOL, LEGACY_PROTOCOL],
                "capabilities": {"tools": {}},
                "_meta": {"io.modelcontextprotocol/serverInfo": {
                    "name": "astrolab", "version": env!("CARGO_PKG_VERSION")}}}),
            "ping" => json!({}),
            "tools/list" => json!({"tools": tools()}),
            "tools/call" => {
                let Some(name) = params["name"].as_str() else {
                    return Some(error(id, -32602, "Missing tool name"));
                };
                if !tools()
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|v| v["name"] == name)
                {
                    return Some(error(id, -32602, "Unknown tool"));
                }
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                call(name, args)
            }
            _ => return Some(error(id, -32601, "Method not found")),
        };
        if modern {
            result["resultType"] = json!("complete");
        }
        Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
    }

    fn error(id: Value, code: i32, message: &str) -> Value {
        json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
    }

    fn call(name: &str, args: Value) -> Value {
        match forward(name, args) {
            Ok(result) if name == "get_thumbnail" => {
                let metadata = result["metadata"].clone();
                json!({"content": [{"type": "text", "text": metadata.to_string()}, result["image"]],
                    "structuredContent": metadata})
            }
            Ok(result) => json!({"content": [{"type": "text", "text": result.to_string()}],
                "structuredContent": result}),
            Err(error) => {
                json!({"isError": true, "content": [{"type": "text", "text": error.to_string()}]})
            }
        }
    }
}
