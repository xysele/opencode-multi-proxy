// Ported from yetone/magpie internal/gateway/zenfree_shell.go:
// A compatible Bash tool stands in for OpenCode's `shell` tool, with its
// parameters and calls translated both ways so Zen sees OpenCode's exact
// `shell` schema while the agent receives its own `Bash` tool calls.

const ALLOWED_SCHEMA_KEYS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "description",
  "title",
  "$schema",
  "$id",
  "$comment",
]);

const ALLOWED_PROP_KEYS = new Set([
  "type",
  "description",
  "title",
  "default",
  "examples",
  "$comment",
]);

const KNOWN_TYPES = {
  command: "string",
  description: "string",
  workdir: "string",
  timeout: "integer",
  background: "boolean",
  run_in_background: "boolean",
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSimple(obj, allowed) {
  if (!isObject(obj)) return false;
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

export function shellStandIn(name, schema) {
  if (typeof name !== "string" || name.toLowerCase() !== "bash") return null;
  if (!isSimple(schema, ALLOWED_SCHEMA_KEYS) || schema.type !== "object") return null;
  if (!isObject(schema.properties)) return null;

  const props = {};
  for (const [propName, raw] of Object.entries(schema.properties)) {
    const want = KNOWN_TYPES[propName];
    if (!want) continue;
    if (!isSimple(raw, ALLOWED_PROP_KEYS)) return null;
    if (raw.type !== want && !(propName === "timeout" && raw.type === "number")) return null;
    props[propName] = raw.type;
  }
  if (props.command !== "string") return null;

  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const reqName of required) {
    if (!KNOWN_TYPES[reqName] || reqName === "workdir" || !props[reqName]) return null;
  }

  function upstreamObject(args) {
    if (!isObject(args)) return args;
    const out = {};
    for (const key of ["command", "workdir", "timeout", "background"]) {
      if (Object.hasOwn(args, key)) out[key] = args[key];
    }
    if (Object.hasOwn(args, "run_in_background")) out.background = args.run_in_background;
    return out;
  }

  function upstream(raw) {
    if (typeof raw !== "string") return raw;
    try {
      const parsed = JSON.parse(raw);
      if (!isObject(parsed)) return raw;
      return JSON.stringify(upstreamObject(parsed));
    } catch {
      return raw;
    }
  }

  function downstreamObject(args) {
    if (!isObject(args)) return args;
    const out = {};
    for (const key of ["command", "description", "workdir", "timeout", "background"]) {
      if (Object.hasOwn(args, key) && props[key]) out[key] = args[key];
    }
    if (!props.workdir && typeof args.workdir === "string" && args.workdir && typeof args.command === "string") {
      out.command = `cd -- '${args.workdir.replaceAll("'", `'\"'\"'`)}' && ${args.command}`;
    }
    if (props.run_in_background && Object.hasOwn(args, "background")) {
      out.run_in_background = args.background;
    }
    const defaults = {
      description: "Run a shell command",
      timeout: 120000,
      background: false,
      run_in_background: false,
    };
    for (const [key, value] of Object.entries(defaults)) {
      if (!Object.hasOwn(out, key) && required.includes(key)) out[key] = value;
    }
    return out;
  }

  function downstream(raw) {
    if (typeof raw !== "string") return raw;
    try {
      const parsed = JSON.parse(raw);
      if (!isObject(parsed)) return raw;
      return JSON.stringify(downstreamObject(parsed));
    } catch {
      return raw;
    }
  }

  return { name, props, required, upstream, upstreamObject, downstream, downstreamObject };
}
