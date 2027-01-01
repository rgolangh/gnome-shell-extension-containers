def escape_data:
  gsub("%"; "%25")
  | gsub("\r"; "%0D")
  | gsub("\n"; "%0A");

def escape_property:
  escape_data
  | gsub(":"; "%3A")
  | gsub(","; "%2C");

def source_path:
  (.evidence[0].path // "") | sub("^/tmp/extension/"; "");

def allowed_finding($allowlist):
  . as $finding
  | [$allowlist[] | select(
      .rule_id == $finding.rule_id
      and .severity == $finding.severity
      and .path == ($finding | source_path)
      and .message == $finding.message
      and .snippet == ($finding.evidence[0].snippet // null)
    )]
  | .[0] // null;

(.findings // [])[]
| . as $finding
| ($finding | allowed_finding($allowlist[0])) as $allowed
| (if $allowed != null then "notice"
   elif .severity == "error" then "error"
   elif .severity == "manual_review" then "notice"
   else "warning" end) as $level
| (($finding.evidence[0].path // "") | sub("^/tmp/extension/"; "src/")) as $file
| ($finding.evidence[0].line // null) as $line
| ($finding.rule_id | escape_property) as $title
| (($finding.message + (if $allowed == null then "" else " (allowlisted: \($allowed.reason))" end)) | escape_data) as $message
| if $file == "" then
    "::\($level) title=\($title)::\($message)"
  elif $line == null then
    "::\($level) file=\($file | escape_property),title=\($title)::\($message)"
  else
    "::\($level) file=\($file | escape_property),line=\($line),title=\($title)::\($message)"
  end
