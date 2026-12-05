// CSP-safe recursive JSON Schema validator for src/lesson/schema-definitions.js.
// Evaluates declarative schema objects directly without runtime code generation.

const SUPPORTED_KEYWORDS = new Set([
  'type',
  'const',
  'enum',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
  'uniqueItems',
  'items',
  'minProperties',
  'required',
  'properties',
  'additionalProperties',
  'anyOf',
  'oneOf',
]);

const SUPPORTED_TYPES = new Set([
  'object',
  'array',
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]);

function escapePointer(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
}

function codePointLength(value) {
  let count = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
    count++;
  }
  return count;
}

function deepEqual(a, b) {
  if (a === b || (Number.isNaN(a) && Number.isNaN(b))) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  const aIsArray = Array.isArray(a);
  if (aIsArray !== Array.isArray(b)) return false;
  if (aIsArray) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key) || !deepEqual(a[key], b[key])) return false;
  }
  return true;
}

function hasDuplicateItems(array) {
  if (array.length < 2) return false;
  let allPrimitives = true;
  for (let i = 0; i < array.length; i++) {
    const item = array[i];
    if (item !== null && typeof item === 'object') {
      allPrimitives = false;
      break;
    }
  }
  if (allPrimitives) {
    const seen = new Set();
    for (let i = 0; i < array.length; i++) {
      if (seen.has(array[i])) return true;
      seen.add(array[i]);
    }
    return false;
  }
  for (let i = 0; i < array.length; i++) {
    for (let j = i + 1; j < array.length; j++) {
      if (deepEqual(array[i], array[j])) return true;
    }
  }
  return false;
}

function matchesType(value, type) {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: throw new TypeError(`unsupported JSON Schema type: ${type}`);
  }
}

function compileNode(schema, formats) {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) {
    throw new TypeError('JSON Schema node must be a plain object');
  }
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) {
      throw new TypeError(`unsupported JSON Schema keyword: ${key}`);
    }
  }
  if (schema.type !== undefined && !SUPPORTED_TYPES.has(schema.type)) {
    throw new TypeError(`unsupported JSON Schema type: ${schema.type}`);
  }
  if (schema.additionalProperties !== undefined
    && typeof schema.additionalProperties !== 'boolean'
    && (schema.additionalProperties === null || typeof schema.additionalProperties !== 'object' || Array.isArray(schema.additionalProperties))) {
    throw new TypeError('JSON Schema additionalProperties must be a boolean or schema object');
  }

  const rawFormat = schema.format !== undefined && formats && Object.hasOwn(formats, schema.format)
    ? formats[schema.format]
    : undefined;
  const compiled = {
    type: schema.type,
    hasConst: Object.hasOwn(schema, 'const'),
    constValue: schema.const,
    enumValues: schema.enum,
    minLength: schema.minLength,
    maxLength: schema.maxLength,
    pattern: schema.pattern !== undefined ? new RegExp(schema.pattern, 'u') : undefined,
    patternSource: schema.pattern,
    formatName: schema.format,
    formatFn: rawFormat !== undefined
      ? (typeof rawFormat === 'function' ? rawFormat : rawFormat?.validate)
      : undefined,
    minimum: schema.minimum,
    maximum: schema.maximum,
    exclusiveMinimum: schema.exclusiveMinimum,
    exclusiveMaximum: schema.exclusiveMaximum,
    minItems: schema.minItems,
    maxItems: schema.maxItems,
    uniqueItems: schema.uniqueItems === true,
    items: schema.items !== undefined ? compileNode(schema.items, formats) : undefined,
    minProperties: schema.minProperties,
    required: schema.required,
    properties: schema.properties !== undefined
      ? Object.entries(schema.properties).map(([k, s]) => [k, escapePointer(k), compileNode(s, formats)])
      : undefined,
    propertyKeys: schema.properties !== undefined ? new Set(Object.keys(schema.properties)) : undefined,
    disallowAdditional: schema.additionalProperties === false,
    additionalSchema: schema.additionalProperties && typeof schema.additionalProperties === 'object'
      ? compileNode(schema.additionalProperties, formats)
      : undefined,
    anyOf: schema.anyOf !== undefined ? schema.anyOf.map((branch) => compileNode(branch, formats)) : undefined,
    oneOf: schema.oneOf !== undefined ? schema.oneOf.map((branch) => compileNode(branch, formats)) : undefined,
  };

  if (schema.format !== undefined && typeof compiled.formatFn !== 'function') {
    throw new TypeError(`unknown JSON Schema format: ${schema.format}`);
  }
  return compiled;
}

function validateNode(node, value, path, errors) {
  if (node.type !== undefined && !matchesType(value, node.type)) {
    errors.push({
      instancePath: path,
      keyword: 'type',
      message: `must be ${node.type}`,
      params: { type: node.type },
    });
    return;
  }

  if (node.hasConst && !deepEqual(value, node.constValue)) {
    errors.push({
      instancePath: path,
      keyword: 'const',
      message: 'must be equal to constant',
      params: { allowedValue: node.constValue },
    });
  }

  if (node.enumValues !== undefined && !node.enumValues.some((allowed) => deepEqual(value, allowed))) {
    errors.push({
      instancePath: path,
      keyword: 'enum',
      message: 'must be equal to one of the allowed values',
      params: { allowedValues: node.enumValues },
    });
  }

  if (typeof value === 'string') {
    if (node.minLength !== undefined || node.maxLength !== undefined) {
      const length = codePointLength(value);
      if (node.minLength !== undefined && length < node.minLength) {
        errors.push({
          instancePath: path,
          keyword: 'minLength',
          message: `must NOT have fewer than ${node.minLength} characters`,
          params: { limit: node.minLength },
        });
      }
      if (node.maxLength !== undefined && length > node.maxLength) {
        errors.push({
          instancePath: path,
          keyword: 'maxLength',
          message: `must NOT have more than ${node.maxLength} characters`,
          params: { limit: node.maxLength },
        });
      }
    }
    if (node.pattern !== undefined && !node.pattern.test(value)) {
      errors.push({
        instancePath: path,
        keyword: 'pattern',
        message: `must match pattern "${node.patternSource}"`,
        params: { pattern: node.patternSource },
      });
    }
    if (node.formatFn !== undefined && !node.formatFn(value)) {
      errors.push({
        instancePath: path,
        keyword: 'format',
        message: `must match format "${node.formatName}"`,
        params: { format: node.formatName },
      });
    }
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    if (node.minimum !== undefined && value < node.minimum) {
      errors.push({
        instancePath: path,
        keyword: 'minimum',
        message: `must be >= ${node.minimum}`,
        params: { comparison: '>=', limit: node.minimum },
      });
    }
    if (node.maximum !== undefined && value > node.maximum) {
      errors.push({
        instancePath: path,
        keyword: 'maximum',
        message: `must be <= ${node.maximum}`,
        params: { comparison: '<=', limit: node.maximum },
      });
    }
    if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) {
      errors.push({
        instancePath: path,
        keyword: 'exclusiveMinimum',
        message: `must be > ${node.exclusiveMinimum}`,
        params: { comparison: '>', limit: node.exclusiveMinimum },
      });
    }
    if (node.exclusiveMaximum !== undefined && value >= node.exclusiveMaximum) {
      errors.push({
        instancePath: path,
        keyword: 'exclusiveMaximum',
        message: `must be < ${node.exclusiveMaximum}`,
        params: { comparison: '<', limit: node.exclusiveMaximum },
      });
    }
  } else if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) {
      errors.push({
        instancePath: path,
        keyword: 'minItems',
        message: `must NOT have fewer than ${node.minItems} items`,
        params: { limit: node.minItems },
      });
    }
    if (node.maxItems !== undefined && value.length > node.maxItems) {
      errors.push({
        instancePath: path,
        keyword: 'maxItems',
        message: `must NOT have more than ${node.maxItems} items`,
        params: { limit: node.maxItems },
      });
    }
    if (node.uniqueItems && hasDuplicateItems(value)) {
      errors.push({
        instancePath: path,
        keyword: 'uniqueItems',
        message: 'must NOT have duplicate items',
        params: {},
      });
    }
    if (node.items !== undefined) {
      for (let i = 0; i < value.length; i++) {
        validateNode(node.items, value[i], `${path}/${i}`, errors);
      }
    }
  } else if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value);
    if (node.minProperties !== undefined && keys.length < node.minProperties) {
      errors.push({
        instancePath: path,
        keyword: 'minProperties',
        message: `must NOT have fewer than ${node.minProperties} properties`,
        params: { limit: node.minProperties },
      });
    }
    if (node.required !== undefined) {
      for (const prop of node.required) {
        if (!Object.hasOwn(value, prop)) {
          errors.push({
            instancePath: path,
            keyword: 'required',
            message: `must have required property '${prop}'`,
            params: { missingProperty: prop },
          });
        }
      }
    }
    if (node.disallowAdditional || node.additionalSchema !== undefined) {
      for (const key of keys) {
        if (node.propertyKeys?.has(key)) continue;
        if (node.disallowAdditional) {
          errors.push({
            instancePath: path,
            keyword: 'additionalProperties',
            message: 'must NOT have additional properties',
            params: { additionalProperty: key },
          });
        } else {
          validateNode(node.additionalSchema, value[key], `${path}/${escapePointer(key)}`, errors);
        }
      }
    }
    if (node.properties !== undefined) {
      for (const [key, escaped, propNode] of node.properties) {
        if (Object.hasOwn(value, key)) {
          validateNode(propNode, value[key], `${path}/${escaped}`, errors);
        }
      }
    }
  }

  if (node.anyOf !== undefined) {
    const branchErrors = [];
    let matched = false;
    for (const branch of node.anyOf) {
      const candidateErrors = [];
      validateNode(branch, value, path, candidateErrors);
      if (candidateErrors.length === 0) {
        matched = true;
        break;
      }
      branchErrors.push(...candidateErrors);
    }
    if (!matched) {
      errors.push(...branchErrors, {
        instancePath: path,
        keyword: 'anyOf',
        message: 'must match a schema in anyOf',
        params: {},
      });
    }
  }

  if (node.oneOf !== undefined) {
    const branchErrors = [];
    const passing = [];
    for (let i = 0; i < node.oneOf.length; i++) {
      const candidateErrors = [];
      validateNode(node.oneOf[i], value, path, candidateErrors);
      if (candidateErrors.length === 0) passing.push(i);
      else branchErrors.push(...candidateErrors);
    }
    if (passing.length !== 1) {
      if (passing.length === 0) errors.push(...branchErrors);
      errors.push({
        instancePath: path,
        keyword: 'oneOf',
        message: 'must match exactly one schema in oneOf',
        params: { passingSchemas: passing.length > 1 ? passing : null },
      });
    }
  }
}

export function compileSchema(schema, formats = {}) {
  const root = compileNode(schema, formats);
  function validate(value) {
    const errors = [];
    validateNode(root, value, '', errors);
    validate.errors = errors.length ? errors : null;
    return errors.length === 0;
  }
  validate.errors = null;
  return validate;
}
