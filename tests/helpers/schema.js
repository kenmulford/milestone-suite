'use strict';

// Walks the keywords coherence-result.json uses, because built-ins only means no schema package.
function validate(schema, value, at = '$') {
  const errors = [];
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${at}: not an object`];
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${at}: missing ${key}`);
    }
    const props = schema.properties || {};
    for (const key of Object.keys(value)) {
      if (!(key in props)) {
        if (schema.additionalProperties === false) errors.push(`${at}: unknown key ${key}`);
      } else {
        errors.push(...validate(props[key], value[key], `${at}.${key}`));
      }
    }
    return errors;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${at}: not an array`];
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${at}: fewer than ${schema.minItems} items`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, `${at}[${i}]`)));
    return errors;
  }
  if (schema.type === 'string' && typeof value !== 'string') return [`${at}: not a string`];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: not in enum`);
  if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at}: too short`);
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: pattern`);
  if (schema.anyOf && !schema.anyOf.some((s) => validate(s, value, at).length === 0)) errors.push(`${at}: matches no anyOf`);
  return errors;
}

module.exports = { validate };
