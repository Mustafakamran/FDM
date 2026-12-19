//! verify <file> <file.sig> <tauri.conf.json>: is this update signed the way installed FDMs expect?
//! They refuse anything else, so nothing is published without it.
use base64::Engine;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let text = |b64: &str| String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b64.trim()).expect("base64")).expect("text");
    let conf: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&a[3]).expect("config")).expect("json");
    let key = minisign_verify::PublicKey::decode(&text(conf["plugins"]["updater"]["pubkey"].as_str().expect("pubkey"))).expect("public key");
    let sig = minisign_verify::Signature::decode(&text(&std::fs::read_to_string(&a[2]).expect("signature file"))).expect("signature");
    key.verify(&std::fs::read(&a[1]).expect("file"), &sig, true).expect("NOT signed with FDM's key");
    println!("signed with FDM's key");
}
