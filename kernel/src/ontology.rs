//! The part of JSON Schema a world's ontology may use, and the check of data against it.
//!
//! Supported: `type`, `required`, `properties`, `enum`, `additionalProperties` (true or false),
//! `items`, `maxItems`, `maxLength` (in characters), `minimum`, `maximum`. `title`, `description` and `default` are
//! allowed as notes. Any other keyword is refused when a type is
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
            "items" => check_schema(rule, &here)?,
            "maxItems" | "maxLength" => {
                if !rule.is_u64() {
                    return Err(violation(&here, "must be a whole number, zero or more"));
                }
            }
            "minimum" | "maximum" => {
                if !rule.is_number() {
                    return Err(violation(&here, "must be a number"));
                }
            }
            "title" | "description" | "default" => {}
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
    let most = |key: &str| schema.get(key).and_then(Value::as_u64).map(|n| n as usize);
    if let (Some(n), Some(text)) = (most("maxLength"), value.as_str())
        && text.chars().count() > n
    {
        return Err(violation(path, format!("must be at most {n} characters")));
    }
    if let Some(n) = value.as_f64() {
        let bound = |key: &str| schema.get(key).filter(|b| b.is_number());
        if let Some(least) = bound("minimum").filter(|b| b.as_f64().is_some_and(|b| n < b)) {
            return Err(violation(path, format!("must be {least} or more")));
        }
        if let Some(most) = bound("maximum").filter(|b| b.as_f64().is_some_and(|b| n > b)) {
            return Err(violation(path, format!("must be {most} or less")));
        }
    }
    if let Some(list) = value.as_array() {
        if let Some(n) = most("maxItems")
            && list.len() > n
        {
            return Err(violation(path, format!("must have at most {n} entries")));
        }
        if let Some(sub) = schema.get("items") {
            for (i, item) in list.iter().enumerate() {
                check_data(sub, item, &format!("{path}.{i}"))?;
            }
        }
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
    fn a_list_and_a_text_can_be_bounded() {
        let schema = json!({ "properties": { "list": { "type": "array", "maxItems": 2, "items": {
            "type": "object", "required": ["text"], "properties": { "text": { "type": "string", "maxLength": 3 } }
        } } } });
        check_schema(&schema, "schema").unwrap();
        assert_eq!(check_data(&schema, &json!({ "list": [{ "text": "abc" }, { "text": "ééé" }] }), "data"), Ok(()));
        for (bad, path) in [
            (json!({ "list": [{ "text": "a" }, { "text": "b" }, { "text": "c" }] }), "data.list"),
            (json!({ "list": [{ "text": "a" }, {}] }), "data.list.1.text"),
            (json!({ "list": [{ "text": "abcd" }] }), "data.list.0.text"),
        ] {
            assert_eq!(check_data(&schema, &bad, "data").unwrap_err().path, path, "{bad}");
        }
        assert_eq!(check_schema(&json!({ "maxLength": -1 }), "schema").unwrap_err().path, "schema.maxLength");
    }

    #[test]
    fn a_number_can_be_bounded() {
        let schema = json!({ "properties": { "days": { "type": "integer", "minimum": 1, "maximum": 30, "default": null, "description": "How long." } } });
        check_schema(&schema, "schema").unwrap();
        for good in [1, 30] {
            assert_eq!(check_data(&schema, &json!({ "days": good }), "data"), Ok(()));
        }
        for (bad, reason) in [(0, "must be 1 or more"), (-3, "must be 1 or more"), (31, "must be 30 or less")] {
            assert_eq!(check_data(&schema, &json!({ "days": bad }), "data"), Err(violation("data.days", reason)));
        }
    }

    #[test]
    fn a_rule_the_kernel_cannot_enforce_is_refused() {
        for (schema, path) in [
            (json!("string"), "schema"),
            (json!({ "minimum": "1" }), "schema.minimum"),
            (json!({ "type": "text" }), "schema.type"),
            (json!({ "properties": { "a": { "pattern": "x" } } }), "schema.properties.a.pattern"),
            (json!({ "additionalProperties": {} }), "schema.additionalProperties"),
        ] {
            assert_eq!(check_schema(&schema, "schema").unwrap_err().path, path, "{schema}");
        }
    }
}
