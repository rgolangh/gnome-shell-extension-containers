def source_path:
  (.evidence[0].path // "") | sub("^/tmp/extension/"; "");

def is_allowlisted($allowlist):
  . as $finding
  | any($allowlist[];
      .rule_id == $finding.rule_id
      and .severity == $finding.severity
      and .path == ($finding | source_path)
      and .message == $finding.message
      and .snippet == ($finding.evidence[0].snippet // null)
    );

[
  (.findings // [])[]
  | select(.severity == "error")
  | select((is_allowlisted($allowlist[0])) | not)
]
| length == 0
