#!/usr/bin/env python3
"""
Generate DTO-aligned upstream CLI parameter YAML docs for Platypus providers.
- Fetches official OpenAPI 3.x specs for 9 commercial JSON APIs and MCP tools/list for parallel_free.
- Filters out deprecated fields and non-search categories (stream, session_id, usage attribution).
- Rewrites Platypus-managed protected fields into unified Standard DTO CLI flags to avoid model confusion.
- Outputs concise YAML references into references/provider-cli/<provider>.yaml.
"""
import json
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "references" / "provider-cli"

STANDARD_DTO_LINES = [
    "standard_dto_flags: # Unified Platypus CLI flags (already adapted from upstream fields)",
    '  --search: {type: "string (required)", description: "Search query string"}',
    '  --limit: {type: "integer (1-50, default 5)", description: "Maximum number of results"}',
    '  --snippet_max_chars: {type: "integer (default 1000)", description: "Maximum snippet characters per result"}',
    '  --include_domains: {type: "string (repeatable or JSON array)", description: "Only include results from these domains"}',
    '  --exclude_domains: {type: "string (repeatable or JSON array)", description: "Exclude results from these domains"}',
    '  --after: {type: "YYYY-MM-DD", description: "Published on or after date (inclusive)"}',
    '  --before: {type: "YYYY-MM-DD", description: "Published on or before date (inclusive)"}',
    '  --between: {type: "YYYY-MM-DD,YYYY-MM-DD", description: "Published within date range (inclusive)"}',
    '  --title_contains: {type: "string", description: "Local filter: title must contain text"}',
    '  --url_contains: {type: "string", description: "Local filter: URL must contain text"}',
    '  --site_path: {type: "host/path", description: "Local filter: restrict to host/path prefix"}',
    '  --max_per_host: {type: "integer", description: "Max results per host"}',
]

# Non-search / unsafe / stateful fields excluded from CLI parameter docs
GLOBAL_EXCLUDED = {
    "stream",
    "streaming",
    "session_id",
    "userIdentifier",
    "include_usage",
}


def fetch_json(url: str, timeout: int = 20):
    req = urllib.request.Request(url, headers={"User-Agent": "Platypus-DocGen/2.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def resolve_ref(doc, obj, seen=None):
    if seen is None:
        seen = set()
    if isinstance(obj, dict):
        if "$ref" in obj:
            ref = obj["$ref"]
            if ref in seen:
                return {"type": "object", "description": f"(recursive ref {ref})"}
            seen = seen | {ref}
            cur = doc
            for part in ref.lstrip("#/").split("/"):
                cur = cur[part]
            merged = dict(cur)
            for k, v in obj.items():
                if k != "$ref":
                    merged[k] = v
            return resolve_ref(doc, merged, seen)
        if "allOf" in obj:
            combined = {}
            props = {}
            for sub in obj["allOf"]:
                r = resolve_ref(doc, sub, seen)
                if isinstance(r, dict):
                    for k, v in r.items():
                        if k == "properties" and isinstance(v, dict):
                            props.update(v)
                        elif k not in combined:
                            combined[k] = v
            for k, v in obj.items():
                if k == "allOf":
                    continue
                if k == "properties" and isinstance(v, dict):
                    props.update(resolve_ref(doc, v, seen))
                else:
                    combined[k] = resolve_ref(doc, v, seen)
            if props:
                combined["properties"] = props
            return combined
        return {k: resolve_ref(doc, v, seen) for k, v in obj.items()}
    if isinstance(obj, list):
        return [resolve_ref(doc, x, seen) for x in obj]
    return obj


def yaml_escape(s: str) -> str:
    s = re.sub(r"\s+", " ", str(s).strip())
    if len(s) > 320:
        s = s[:317] + "..."
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def extract_desc(prop: dict) -> str:
    if prop.get("description"):
        return prop["description"]
    for comb in ("anyOf", "oneOf"):
        if comb in prop:
            descs = []
            for item in prop[comb]:
                if isinstance(item, dict) and item.get("type") != "null" and item.get("description"):
                    d = item["description"].strip()
                    if d not in descs:
                        descs.append(d)
            if descs:
                return " / ".join(descs)
    return prop.get("title") or ""


def summarize_type(prop: dict) -> str:
    if "type" in prop:
        t = prop["type"]
        if isinstance(t, list):
            t = [x for x in t if x != "null"]
            return " | ".join(map(str, t)) if t else "any"
        if t == "array":
            return f"array<{summarize_type(prop.get('items', {}))}>"
        return str(t)
    for comb in ("anyOf", "oneOf"):
        if comb in prop:
            subtypes = []
            for item in prop[comb]:
                if not isinstance(item, dict) or item.get("type") == "null":
                    continue
                if "const" in item:
                    subtypes.append(f'"{item["const"]}"')
                elif "enum" in item:
                    subtypes.append("enum(" + "|".join(map(str, item["enum"][:12])) + ")")
                elif "type" in item or "anyOf" in item or "oneOf" in item:
                    subtypes.append(summarize_type(item))
                elif "properties" in item:
                    subtypes.append("object")
            uniq = list(dict.fromkeys(subtypes))
            return " | ".join(uniq) if uniq else "any"
    if "properties" in prop:
        return "object"
    return "any"


def extract_enum(prop: dict):
    if "enum" in prop:
        return prop["enum"]
    for comb in ("anyOf", "oneOf"):
        if comb in prop:
            vals = []
            for item in prop[comb]:
                if isinstance(item, dict):
                    if "const" in item:
                        vals.append(item["const"])
                    elif "enum" in item:
                        vals.extend(item["enum"])
            if vals:
                return vals
    return None


def extract_nested_props(prop: dict):
    if "properties" in prop:
        return prop["properties"]
    for comb in ("anyOf", "oneOf"):
        if comb in prop:
            for item in prop[comb]:
                if isinstance(item, dict):
                    if "properties" in item:
                        return item["properties"]
                    sub = extract_nested_props(item)
                    if sub:
                        return sub
    return None


def render_flags(props: dict, prefix: str = "", skip_keys=None, max_depth: int = 2, depth: int = 0):
    lines = []
    for k, v in props.items():
        if not isinstance(v, dict):
            continue
        if (skip_keys and k in skip_keys) or k in GLOBAL_EXCLUDED or v.get("deprecated"):
            continue
        flag_name = f"--{prefix}{k}" if prefix else f"--{k}"
        t = summarize_type(v)
        desc = extract_desc(v)
        enum_vals = extract_enum(v)
        default_val = v.get("default")
        nested = extract_nested_props(v)
        lines.append(f"  {flag_name}:")
        lines.append(f"    type: {yaml_escape(t)}")
        if default_val is not None:
            lines.append(f"    default: {json.dumps(default_val, ensure_ascii=False)}")
        if enum_vals:
            if len(enum_vals) > 20:
                lines.append(f"    enum_sample: {json.dumps(enum_vals[:15], ensure_ascii=False)} # total {len(enum_vals)} values")
            else:
                lines.append(f"    enum: {json.dumps(enum_vals, ensure_ascii=False)}")
        for ck in ("minimum", "maximum", "maxLength", "minLength"):
            if ck in v:
                lines.append(f"    {ck}: {v[ck]}")
        if desc:
            lines.append(f"    description: {yaml_escape(desc)}")
        if nested and depth < max_depth:
            lines.extend(render_flags(nested, prefix=f"{prefix}{k}.", skip_keys=None, max_depth=max_depth, depth=depth + 1))
    return lines


def extract_openapi_props(doc: dict, path_key: str, method: str) -> dict:
    op = doc["paths"][path_key][method]
    if method == "get":
        props = {}
        for p in op.get("parameters", []):
            p = resolve_ref(doc, p)
            if p.get("in") == "query":
                schema = resolve_ref(doc, p.get("schema", {}))
                if p.get("description") and not schema.get("description"):
                    schema["description"] = p["description"]
                if p.get("deprecated"):
                    schema["deprecated"] = True
                props[p["name"]] = schema
        return props
    rb = resolve_ref(doc, op["requestBody"])
    schema = rb["content"]["application/json"]["schema"]
    return schema.get("properties", {})


OPENAPI_PROVIDERS = [
    {
        "name": "exa",
        "url": "https://api.exa.ai/openapi.json",
        "path": "/search",
        "method": "post",
        "endpoint": "POST https://api.exa.ai/search",
        "defaults": "type=auto, contents.highlights=true (passing --contents.highlights.* auto-upgrades boolean default to object)",
        "protected": {"query", "numResults", "startPublishedDate", "endPublishedDate", "includeDomains", "excludeDomains"},
        "mapping": "query -> --search | numResults -> --limit | includeDomains -> --include_domains | excludeDomains -> --exclude_domains | startPublishedDate/endPublishedDate -> --after/--before/--between",
    },
    {
        "name": "keenable",
        "url": "https://api.keenable.ai/openapi.json",
        "path": "/v1/search",
        "method": "post",
        "endpoint": "POST https://api.keenable.ai/v1/search",
        "defaults": "mode=pro, snippet_max_length=<snippet_max_chars>",
        "protected": {"query", "max_results", "site", "exclude_domains", "published_after", "published_before", "snippet_max_length"},
        "mapping": "query -> --search | max_results -> --limit | site -> --include_domains | exclude_domains -> --exclude_domains | published_after/published_before -> --after/--before/--between | snippet_max_length -> --snippet_max_chars",
    },
    {
        "name": "perplexity",
        "url": "https://docs.perplexity.ai/openapi.json",
        "path": "/search",
        "method": "post",
        "endpoint": "POST https://api.perplexity.ai/search",
        "defaults": "search_type=web",
        "protected": {"query", "max_results", "search_domain_filter", "search_after_date_filter", "search_before_date_filter"},
        "mapping": "query -> --search | max_results -> --limit | search_domain_filter -> --include_domains | search_after_date_filter/search_before_date_filter -> --after/--before/--between",
    },
    {
        "name": "parallel",
        "url": "https://docs.parallel.ai/public-openapi.json",
        "path": "/v1/search",
        "method": "post",
        "endpoint": "POST https://api.parallel.ai/v1/search",
        "defaults": "mode=fast (cost-controlled default)",
        "protected": {"search_queries", "advanced_settings"},
        "mapping": "search_queries -> --search | advanced_settings -> managed by --limit, --include_domains, --exclude_domains, --after",
    },
    {
        "name": "brave",
        "url": "https://api-dashboard.search.brave.com/openapi.json",
        "path": "/v1/web/search",
        "method": "get",
        "endpoint": "GET https://api.search.brave.com/res/v1/web/search",
        "defaults": "result_filter=web (GET transport: top-level scalar flags only; result_filter locked to web|news)",
        "protected": {"q", "count", "freshness"},
        "mapping": "q -> --search (+ site: pushdown) | count -> --limit | freshness -> --after/--before/--between",
    },
    {
        "name": "tavily",
        "url": "https://docs.tavily.com/documentation/api-reference/openapi.json",
        "path": "/search",
        "method": "post",
        "endpoint": "POST https://api.tavily.com/search",
        "defaults": "search_depth=basic, topic=general",
        "protected": {"query", "max_results", "include_domains", "exclude_domains", "start_date", "end_date", "filter_by_published_date"},
        "mapping": "query -> --search | max_results -> --limit | include_domains -> --include_domains | exclude_domains -> --exclude_domains | start_date/end_date/filter_by_published_date -> --after/--before/--between",
    },
    {
        "name": "you",
        "url": "https://you.com/docs/openapi/web-search.json",
        "path": "/v1/search",
        "method": "post",
        "endpoint": "POST https://ydc-index.io/v1/search",
        "defaults": "extraction.extraction_mode=highlights (auto language=ZH-HANS for Chinese queries)",
        "protected": {"query", "count", "freshness", "include_domains", "exclude_domains"},
        "mapping": "query -> --search | count -> --limit | freshness -> --between | include_domains/exclude_domains -> --include_domains/--exclude_domains",
    },
    {
        "name": "tinyfish",
        "url": "https://agent.tinyfish.ai/v1/openapi/search",
        "path": "/",
        "method": "get",
        "endpoint": "GET https://agent.tinyfish.ai/v1/search",
        "defaults": "GET transport: top-level scalar flags only",
        "protected": {"query", "include_domains", "exclude_domains", "after_date", "before_date"},
        "mapping": "query -> --search | include_domains/exclude_domains -> --include_domains/--exclude_domains | after_date/before_date -> --after/--before/--between",
    },
    {
        "name": "linkup",
        "url": "https://api.linkup.so/v1/openapi.json",
        "path": "/v1/search",
        "method": "post",
        "endpoint": "POST https://api.linkup.so/v1/search",
        "defaults": "depth=standard, outputType=searchResults (outputType is protected to preserve response parser)",
        "protected": {"q", "maxResults", "outputType", "includeDomains", "excludeDomains", "fromDate", "toDate"},
        "mapping": "q -> --search | maxResults -> --limit | includeDomains/excludeDomains -> --include_domains/--exclude_domains | fromDate/toDate -> --after/--before/--between",
    },
]

MANUAL_PROVIDERS = {
    "epochal": {
        "endpoint": "POST https://api.epochal.com/v1/search",
        "source": "Official Markdown docs (docs.epochal.com/reference/search.md) & Rust SDK (no public OpenAPI)",
        "defaults": "include_text=false, max_snippet_characters=<snippet_max_chars>",
        "mapping": "query -> --search | num_results -> --limit | domains -> --include_domains | exclude_domains -> --exclude_domains | published_after/published_before -> --after/--before/--between | max_snippet_characters -> --snippet_max_chars",
        "params": {
            "languages": {"type": "array<string>", "description": "Language codes to filter results (repeatable flag, e.g. --languages zh --languages en)."},
            "location": {"type": "string | object", "description": "2-letter ISO country code (e.g. US, CN) or coordinate object (--location.latitude / --location.longitude / --location.country)."},
            "categories": {"type": "array<string>", "enum": ["company", "research paper", "news", "pdf", "github", "personal site", "financial report"], "description": "Vertical category filters (repeatable flag)."},
            "include_text": {"type": "boolean", "default": False, "description": "Return full page text (increases API cost)."},
        },
    },
    "anysearch": {
        "endpoint": "POST https://api.anysearch.com/v1/search",
        "source": "Official docs (www.anysearch.com/docs/api-endpoints/v1-search.md; vertical params discovered via GET /v1/sub-domains)",
        "defaults": "format=markdown",
        "mapping": "query -> --search | max_results -> --limit (domain & date filtering run locally)",
        "params": {
            "zone": {"type": "string", "description": "Regional search zone code."},
            "language": {"type": "string", "description": "Preferred result language."},
            "format": {"type": "string", "enum": ["markdown", "text", "html"], "default": "markdown", "description": "Output snippet format."},
            "tag": {"type": "string", "description": "Vertical domain tag (e.g. finance, code, academic, legal; 39 dynamic tags)."},
            "params": {"type": "object", "description": "Dynamic vertical-specific parameter object (pass nested flags like --params.<field> <value>)."},
        },
    },
    "parallel_free": {
        "endpoint": "POST https://mcp.parallel.ai/mcp (JSON-RPC tools/call web_search)",
        "source": "MCP tools/list inputSchema (free keyless tier, fixed fast mode)",
        "defaults": "Fixed fast mode, keyless anonymous quota",
        "mapping": "search_queries -> --search (+ bare domain site: pushdown; dates checked locally)",
        "params": {
            "objective": {"type": "string", "description": "Natural-language search objective guiding ranking and excerpt extraction."},
            "client_model": {"type": "string", "description": "Optional calling model identifier."},
        },
    },
    "bing_web": {
        "endpoint": "GET https://www.bing.com/search (HTML parser)",
        "source": "Direct HTML web scraping adapter (no public API spec; GET scalar flags only)",
        "defaults": "Keyless HTML search; does NOT support date filters",
        "mapping": "q -> --search (+ site:/-site: pushdown) | count -> --limit",
        "params": {
            "mkt": {"type": "string", "description": "Bing market code (e.g. zh-CN, en-US)."},
            "setlang": {"type": "string", "description": "Bing UI language (e.g. zh-hans, en)."},
            "cc": {"type": "string", "description": "2-letter country code (e.g. CN, US)."},
        },
    },
    "quark": {
        "endpoint": "GET https://quark.sm.cn/s (HTML embedded JSON cards)",
        "source": "Direct mobile HTML scraping adapter (not enabled in default Rust registry)",
        "defaults": "Keyless HTML card search (GET scalar flags only)",
        "mapping": "q -> --search (dates checked locally via utcDay)",
        "params": {
            "page": {"type": "integer", "minimum": 1, "maximum": 10, "description": "Pagination page number (1-10)."},
        },
    },
    "zhihu": {
        "endpoint": "Z-tier exclusive parameter mode (unified DTO unsupported)",
        "source": "Closed SPA docs (placeholder adapter; does not support --search or --providers)",
        "defaults": "Exclusive provider mode only (supports_unified_dto=false)",
        "mapping": "(none — standard DTO flags are rejected)",
        "params": {},
        "unified_dto": False,
    },
    "doubao": {
        "endpoint": "Z-tier exclusive parameter mode (unified DTO unsupported)",
        "source": "Tenant console docs (placeholder adapter; does not support --search or --providers)",
        "defaults": "Exclusive provider mode only (supports_unified_dto=false)",
        "mapping": "(none — standard DTO flags are rejected)",
        "params": {},
        "unified_dto": False,
    },
}


def write_yaml(name: str, endpoint: str, source: str, defaults: str, mapping: str, body_lines: list[str], unified_dto: bool = True):
    header = [
        "# Platypus DTO-Aligned CLI Parameter Reference (Scheme 2: auto CLI-to-JSON -> --extra-json pipeline)",
        f"provider: {name}",
        f"endpoint: {endpoint}",
        f"spec_source: {yaml_escape(source)}",
        f"platypus_defaults: {yaml_escape(defaults)}",
        'cli_usage: "Pass upstream parameters directly as CLI flags (e.g. --objective \\"...\\" or --contents.highlights.maxCharacters 2000). Platypus automatically converts unregistered flags into JSON and runs them through the --extra-json security pipeline."',
    ]
    if unified_dto:
        header.extend(STANDARD_DTO_LINES)
        header.append(f"  # Upstream fields rewritten to Standard DTO flags above: {mapping}")
    else:
        header.append("standard_dto_flags: [] # Z-tier exclusive provider: standard DTO flags are NOT supported")
    header.append("provider_flags:")
    if not body_lines:
        header.append("  {} # No additional provider flags documented yet")
    else:
        header.extend(body_lines)
    out_path = OUT_DIR / f"{name}.yaml"
    out_path.write_text("\n".join(header) + "\n", encoding="utf-8")
    print(f"Generated {out_path.relative_to(ROOT)} ({len(header)} lines)")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for spec in OPENAPI_PROVIDERS:
        try:
            doc = fetch_json(spec["url"])
            props = extract_openapi_props(doc, spec["path"], spec["method"])
            body = render_flags(props, skip_keys=spec["protected"], max_depth=2)
            write_yaml(
                name=spec["name"],
                endpoint=spec["endpoint"],
                source=spec["url"],
                defaults=spec["defaults"],
                mapping=spec["mapping"],
                body_lines=body,
                unified_dto=True,
            )
        except Exception as exc:
            print(f"ERROR fetching {spec['name']} from {spec['url']}: {exc}", file=sys.stderr)
            sys.exit(1)

    for name, info in MANUAL_PROVIDERS.items():
        body = render_flags(info["params"], skip_keys=set(), max_depth=2)
        write_yaml(
            name=name,
            endpoint=info["endpoint"],
            source=info["source"],
            defaults=info["defaults"],
            mapping=info["mapping"],
            body_lines=body,
            unified_dto=info.get("unified_dto", True),
        )


if __name__ == "__main__":
    main()
