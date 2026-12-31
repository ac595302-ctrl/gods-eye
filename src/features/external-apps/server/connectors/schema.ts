export interface RuntimeSchema<T> {
  parse(value: unknown, path?: string): T;
}

export class SchemaValidationError extends Error {
  constructor(readonly path: string, expectation: string) {
    super(`${path} ${expectation}`);
    this.name = 'SchemaValidationError';
  }
}

type SchemaValue<S> = S extends RuntimeSchema<infer T> ? T : never;
type ObjectValue<S extends Record<string, RuntimeSchema<unknown>>> = { [K in keyof S]: SchemaValue<S[K]> };

export function stringSchema(options: { minLength?: number; maxLength?: number } = {}): RuntimeSchema<string> {
  return {
    parse(value, path = '$') {
      if (typeof value !== 'string') throw new SchemaValidationError(path, 'must be a string.');
      if (options.minLength != null && value.length < options.minLength) {
        throw new SchemaValidationError(path, `must contain at least ${options.minLength} character(s).`);
      }
      if (options.maxLength != null && value.length > options.maxLength) {
        throw new SchemaValidationError(path, `must contain at most ${options.maxLength} character(s).`);
      }
      return value;
    },
  };
}

export function numberSchema(options: { integer?: boolean; min?: number; max?: number } = {}): RuntimeSchema<number> {
  return {
    parse(value, path = '$') {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new SchemaValidationError(path, 'must be a finite number.');
      if (options.integer && !Number.isInteger(value)) throw new SchemaValidationError(path, 'must be an integer.');
      if (options.min != null && value < options.min) throw new SchemaValidationError(path, `must be at least ${options.min}.`);
      if (options.max != null && value > options.max) throw new SchemaValidationError(path, `must be at most ${options.max}.`);
      return value;
    },
  };
}

export function booleanSchema(): RuntimeSchema<boolean> {
  return {
    parse(value, path = '$') {
      if (typeof value !== 'boolean') throw new SchemaValidationError(path, 'must be a boolean.');
      return value;
    },
  };
}

export function optionalSchema<T>(schema: RuntimeSchema<T>): RuntimeSchema<T | undefined> {
  return {
    parse(value, path = '$') {
      return value === undefined ? undefined : schema.parse(value, path);
    },
  };
}

export function arraySchema<T>(schema: RuntimeSchema<T>, options: { maxItems?: number } = {}): RuntimeSchema<T[]> {
  return {
    parse(value, path = '$') {
      if (!Array.isArray(value)) throw new SchemaValidationError(path, 'must be an array.');
      if (options.maxItems != null && value.length > options.maxItems) {
        throw new SchemaValidationError(path, `must contain at most ${options.maxItems} item(s).`);
      }
      return value.map((item, index) => schema.parse(item, `${path}[${index}]`));
    },
  };
}

export function objectSchema<const S extends Record<string, RuntimeSchema<unknown>>>(
  shape: S,
  options: { additionalProperties?: boolean } = {},
): RuntimeSchema<ObjectValue<S>> {
  return {
    parse(value, path = '$') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new SchemaValidationError(path, 'must be an object.');
      }
      const object = value as Record<string, unknown>;
      const prototype = Object.getPrototypeOf(object);
      if (prototype !== Object.prototype && prototype !== null) throw new SchemaValidationError(path, 'must be a plain object.');

      if (options.additionalProperties !== true) {
        const extra = Object.keys(object).find((key) => !Object.prototype.hasOwnProperty.call(shape, key));
        if (extra) throw new SchemaValidationError(`${path}.${extra}`, 'is not allowed.');
      }

      const parsed: Record<string, unknown> = {};
      for (const [key, schema] of Object.entries(shape)) {
        parsed[key] = schema.parse(object[key], `${path}.${key}`);
      }
      return parsed as ObjectValue<S>;
    },
  };
}
