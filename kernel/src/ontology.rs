//! The part of JSON Schema a world's ontology may use, and the check of data against it.
//!
//! Supported: `type`, `required`, `properties`, `enum`, `additionalProperties` (true or false).
//! `title` and `description` are allowed as notes. Any other keyword is refused when a type is
//! defined, so a rule is never accepted and then silently ignored.

use serde_json::Value;

const TYPES: [&str; 7] = ["object", "array", "string", "number", "integer", "boolean", "null"];

/// Where a value or a schema broke the rules, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Violation {
    pub path: String,
    pub reason: String,
}

fn violation(path: &str, reason: impl Into<String>) -> Violation {
    Violation { path: path.to_string(), reason: reason.into() }
}

/// Check that a schema uses only what [`check_data`] enforces.
pub fn check_schema(schema: &Value, path: &str) -> Result<(), Violation> {
    let map = schema.as_object().ok_or_else(|| violation(path, "a schema must be an object"))?;
    for (key, rule) in map {
        let here = format!("{path}.{key}");
        match key.as_str() {
            "type" => {
                if !rule.as_str().is_some_and(|t| TYPES.contains(&t)) {
                    return Err(violation(&here, format!("must be one of {}", TYPES.join(", "))));
                }
            }
            "required" => {
                if !rule.as_array().is_some_and(|names| names.iter().all(Value::is_string)) {
                    return Err(violation(&here, "must be a list of names"));
                }
            }
            "properties" => {
                let props = rule.as_object().ok_or_else(|| violation(&here, "must be an object"))?;
                for (name, sub) in props {
                    check_schema(sub, &format!("{here}.{name}"))?;
                }
            }
            "enum" => {
                if !rule.as_array().is_some_and(|options| !options.is_empty()) {
                    return Err(violation(&here, "must be a list with at least one value"));
                }
            }
            "additionalProperties" => {
                if !rule.is_boolean() {
                    return Err(violation(&here, "must be true or false"));
                }
            }
            "title" | "description" => {}
            _ => return Err(violation(&here, "keyword not supported")),
        }
    }
    Ok(())
}

fn has_type(value: &Value, wanted: &str) -> bool {
    match wanted {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "number" => value.is_number(),
        "integer" => value.is_i64() || value.is_u64() || value.as_f64().is_some_and(|n| n.fract() == 0.0),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        _ => false,
    }
}

/// Check `value` against a schema that already passed [`check_schema`].
pub fn check_data(schema: &Value, value: &Value, path: &str) -> Result<(), Violation> {
    if let Some(wanted) = schema.get("type").and_then(Value::as_str)
        && !has_type(value, wanted)
    {
        return Err(violation(path, format!("must be of type {wanted}")));
    }
    if let Some(options) = schema.get("enum").and_then(Value::as_array)
        && !options.contains(value)
    {
        return Err(violation(path, format!("must be one of {}", Value::from(options.clone()))));
    }
    let Some(fields) = value.as_object() else {
        return Ok(());
    };
    for name in schema.get("required").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
        if !fields.contains_key(name) {
            return Err(violation(&format!("{path}.{name}"), "required"));
        }
    }
    let props = schema.get("properties").and_then(Value::as_object);
    let closed = schema.get("additionalProperties") == Some(&Value::Bool(false));
    for (name, field) in fields {
        let here = format!("{path}.{name}");
        match props.and_then(|p| p.get(name)) {
            Some(sub) => check_data(sub, field, &here)?,
            None if closed => return Err(violation(&here, "not allowed by the ontology")),
            None => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn data_is_checked_against_every_supported_rule() {
        let schema = json!({
            "type": "object",
            "required": ["name"],
            "additionalProperties": false,
            "properties": {
                "name": { "type": "string" },
                "size": { "type": "integer" },
                "state": { "enum": ["open", "done"] },
                "place": { "type": "object", "required": ["x"], "properties": { "x": { "type": "number" } } }
            }
        });
        check_schema(&schema, "schema").unwrap();
        let good = json!({ "name": "a", "size": 2, "state": "open", "place": { "x": 1.5, "note": "extra is fine here" } });
        assert_eq!(check_data(&schema, &good, "data"), Ok(()));

        for (bad, path) in [
            (json!([]), "data"),
            (json!({}), "data.name"),
            (json!({ "name": 7 }), "data.name"),
            (json!({ "name": "a", "size": 1.5 }), "data.size"),
            (json!({ "name": "a", "state": "lost" }), "data.state"),
            (json!({ "name": "a", "place": {} }), "data.place.x"),
            (json!({ "name": "a", "color": "red" }), "data.color"),
        ] {
            assert_eq!(check_data(&schema, &bad, "data").unwrap_err().path, path, "{bad}");
        }
    }

    #[test]
    fn a_rule_the_kernel_cannot_enforce_is_refused() {
        for (schema, path) in [
            (json!("string"), "schema"),
            (json!({ "minimum": 1 }), "schema.minimum"),
            (json!({ "type": "text" }), "schema.type"),
            (json!({ "properties": { "a": { "pattern": "x" } } }), "schema.properties.a.pattern"),
            (json!({ "additionalProperties": {} }), "schema.additionalProperties"),
        ] {
            assert_eq!(check_schema(&schema, "schema").unwrap_err().path, path, "{schema}");
        }
    }
}
