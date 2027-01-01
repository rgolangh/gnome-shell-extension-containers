def escape_data:
  gsub("%"; "%25")
  | gsub("\r"; "%0D")
  | gsub("\n"; "%0A");

def escape_property:
  escape_data
  | gsub(":"; "%3A")
  | gsub(","; "%2C");

(.findings // [])[]
| . as $finding
| (if .severity == "error" then "error"
   elif .severity == "manual_review" then "notice"
   else "warning" end) as $level
| (($finding.evidence[0].path // "") | sub("^/tmp/extension/"; "src/")) as $file
| ($finding.evidence[0].line // null) as $line
| ($finding.rule_id | escape_property) as $title
| ($finding.message | escape_data) as $message
| if $file == "" then
    "::\($level) title=\($title)::\($message)"
  elif $line == null then
    "::\($level) file=\($file | escape_property),title=\($title)::\($message)"
  else
    "::\($level) file=\($file | escape_property),line=\($line),title=\($title)::\($message)"
  end
