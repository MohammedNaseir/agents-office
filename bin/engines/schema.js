'use strict';
// JSON-schema helpers for the engines that do not take the runner's schema as it is.

// OpenAI structured output wants "additionalProperties": false on every object and every property
// in "required". An optional property therefore becomes required-and-nullable (strings, numbers,
// enums, objects); an optional array stays an array and may be empty. dropNulls() undoes it.
function strictSchema(schema) {
  const out = JSON.parse(JSON.stringify(schema));
  (function walk(s) {
    if (!s || typeof s !== 'object') return;
    if (s.items) walk(s.items);
    if (s.properties) {
      const wanted = new Set(s.required || []);
      for (const [key, sub] of Object.entries(s.properties)) {
        walk(sub);
        if (!wanted.has(key) && sub.type !== 'array') nullable(sub);
      }
      s.additionalProperties = false;
      s.required = Object.keys(s.properties);
    }
  })(out);
  return out;
}

function nullable(s) {
  s.type = Array.isArray(s.type) ? (s.type.includes('null') ? s.type : [...s.type, 'null']) : [s.type, 'null'];
  if (Array.isArray(s.enum) && !s.enum.includes(null)) s.enum = [...s.enum, null];
}

// The answer as the runner expects it: a null (an optional field the model left out) is no field.
function dropNulls(value) {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, dropNulls(v)]));
  }
  return value;
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeFits = (t, v) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t);

// A small validator: required fields, primitive / array / object types, enums. Returns '' when the
// value fits, else a short sentence saying where it does not.
function validate(schema, value, at = '$') {
  if (!schema) return '';
  const types = schema.type ? [].concat(schema.type) : null;
  if (types && !types.some((t) => typeFits(t, value))) return `${at}: expected ${types.join('|')}, got ${typeOf(value)}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at}: must be one of ${schema.enum.join(', ')}`;
  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i++) { const e = validate(schema.items, value[i], `${at}[${i}]`); if (e) return e; }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (value[key] === undefined) return `${at}: missing required field "${key}"`;
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (value[key] !== undefined) { const e = validate(sub, value[key], `${at}.${key}`); if (e) return e; }
    }
  }
  return '';
}

module.exports = { strictSchema, dropNulls, validate };
