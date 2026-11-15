//! Keeps the Rust wire types, the JSON Schema and the fixtures in agreement.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;
use trainer_core::wire::{ClientMessage, Envelope, ServerMessage};

fn protocol_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../protocol")
}

fn schema() -> Value {
    let path = protocol_dir().join("schema/v1/protocol.schema.json");
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

/// A validator for one named definition of the schema, e.g. "ClientMessage".
fn validator_for(definition: &str) -> jsonschema::Validator {
    let mut root = schema();
    let object = root.as_object_mut().unwrap();
    object.remove("oneOf");
    object.insert("$ref".into(), Value::String(format!("#/$defs/{definition}")));
    jsonschema::validator_for(&root).unwrap()
}

fn fixtures(folder: &str) -> Vec<(String, Value)> {
    let dir = protocol_dir().join("fixtures/v1").join(folder);
    let mut out: Vec<(String, Value)> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .map(|path| {
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            (name, serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap())
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(!out.is_empty(), "no fixtures in {folder}");
    out
}

/// JSON equality that treats 200 and 200.0 as the same number.
fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| json_eq(p, q)),
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| json_eq(v, w)))
        }
        _ => a == b,
    }
}

#[test]
fn valid_fixtures_match_schema() {
    for (folder, definition) in [("client", "ClientMessage"), ("server", "ServerMessage")] {
        let validator = validator_for(definition);
        for (name, value) in fixtures(folder) {
            assert!(validator.is_valid(&value), "{folder}/{name} should match {definition}");
        }
    }
}

#[test]
fn invalid_fixtures_are_rejected_by_schema() {
    let client = validator_for("ClientMessage");
    let server = validator_for("ServerMessage");
    for (name, value) in fixtures("invalid") {
        assert!(!client.is_valid(&value) && !server.is_valid(&value), "invalid/{name} should be rejected");
    }
}

#[test]
fn client_fixtures_round_trip() {
    for (name, value) in fixtures("client") {
        let parsed: Envelope<ClientMessage> =
            serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("client/{name}: {e}"));
        assert_eq!(parsed.v, 1);
        let back = serde_json::to_value(&parsed).unwrap();
        assert!(json_eq(&back, &value), "client/{name} changed in a round trip:\n{back:#}\nvs\n{value:#}");
    }
}

#[test]
fn server_fixtures_round_trip() {
    for (name, value) in fixtures("server") {
        let parsed: Envelope<ServerMessage> =
            serde_json::from_value(value.clone()).unwrap_or_else(|e| panic!("server/{name}: {e}"));
        let back = serde_json::to_value(&parsed).unwrap();
        assert!(json_eq(&back, &value), "server/{name} changed in a round trip:\n{back:#}\nvs\n{value:#}");
    }
}

#[test]
fn unknown_type_fails_to_deserialize() {
    let value = serde_json::json!({"v": 1, "type": "selfDestruct", "id": "c1"});
    assert!(serde_json::from_value::<Envelope<ClientMessage>>(value.clone()).is_err());
    assert!(serde_json::from_value::<Envelope<ServerMessage>>(value).is_err());
}

#[test]
fn every_message_type_has_a_fixture() {
    let schema = schema();
    let defs = schema["$defs"].as_object().unwrap();
    for (folder, prefix) in [("client", "Client_"), ("server", "Server_")] {
        let in_schema: BTreeSet<String> =
            defs.keys().filter_map(|k| k.strip_prefix(prefix)).map(str::to_owned).collect();
        let in_fixtures: BTreeSet<String> = fixtures(folder)
            .into_iter()
            .map(|(name, _)| name.split('.').next().unwrap().to_owned())
            .collect();
        assert_eq!(in_schema, in_fixtures, "{folder} message types and fixtures differ");
    }
}

#[test]
fn client_message_exposes_its_id() {
    let value = serde_json::json!({"v": 1, "type": "setErgTarget", "id": "c7", "watts": 200});
    let parsed: Envelope<ClientMessage> = serde_json::from_value(value).unwrap();
    assert_eq!(parsed.msg.id(), "c7");
}
