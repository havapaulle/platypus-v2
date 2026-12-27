pub const COMMON_FLAGS: &[&str] = &[
    "provider",
    "providers",
    "search",
    "limit",
    "include_domains",
    "exclude_domains",
    "snippet_max_chars",
    "title_contains",
    "url_contains",
    "site_path",
    "max_per_host",
    "after",
    "before",
    "between",
];

pub const RESERVED_FLAGS: &[&str] = &[
    "provider",
    "providers",
    "search",
    "limit",
    "include_domains",
    "exclude_domains",
    "snippet_max_chars",
    "title_contains",
    "url_contains",
    "site_path",
    "max_per_host",
    "after",
    "before",
    "between",
    "help",
    "list",
    "env",
    "ai",
    "sanitized_by_ai",
    "prompt",
    "ai-timeout",
    "provider-timeout",
    "extra-json",
    "extra-json-file",
];

pub fn is_common_flag(name: &str) -> bool {
    COMMON_FLAGS.contains(&name)
}

pub fn is_reserved_flag(name: &str) -> bool {
    RESERVED_FLAGS.contains(&name)
}
