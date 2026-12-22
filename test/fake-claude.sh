#!/bin/bash
# Stands in for Claude Code. FAKE_CLAUDE_PLAN lists one behaviour per call, and the last one repeats.
# Settings reach it through files, because care withholds unknown environment variables.
here="$(cd "$(dirname "$0")" && pwd)"
case "$*" in *--json-schema=*)
  # As a judge, it accepts a text with the word "because", unless judge.plan has another behaviour.
  echo x >> "$here/judge.calls"; printf '%s\n' "$@" > "$here/judge.args"; env > "$here/judge.env"; ls -A > "$here/judge.files"
  quotes='[]'; verdict=fail
  grep -q because <<< "${@: -1}" && { quotes='["because"]'; verdict=pass; }
  grep -q 'Criterion: .*ALWAYS-OK' <<< "${@: -1}" && verdict=pass
  case "$(cat "$here/judge.plan" 2>/dev/null)" in
    accept) verdict=pass; quotes='[]' ;;
    reject) verdict=fail; quotes='[]' ;;
    unsure) verdict=unsure ;;
    invent) verdict=pass; quotes='["words that nobody wrote"]' ;;
    malformed) echo '{"type":"result","subtype":"success","is_error":false,"result":"pass","total_cost_usd":0.001}'; exit ;;
    down) echo '{"type":"result","subtype":"success","is_error":true,"result":"API Error: 529","total_cost_usd":0}'; exit 1 ;;
  esac
  echo "{\"type\":\"system\",\"subtype\":\"init\",\"claude_code_version\":\"$(cat "$here/judge.version" 2>/dev/null || echo 1.0.0)\",\"model\":\"judge-model\"}"
  echo "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"structured_output\":{\"quotes\":$quotes,\"verdict\":\"$verdict\"},\"total_cost_usd\":0.001}"
  exit ;;
esac
mode=real; for arg in "$@"; do [ "$arg" = --safe-mode ] && mode=stock; done
count_file="$here/$mode.count"; n=$(( $(cat "$count_file" 2>/dev/null || echo 0) + 1 )); echo $n > "$count_file"
behaviour=$(sed -n "${n}p" "$here/$mode.plan"); [ -z "$behaviour" ] && behaviour=$(tail -1 "$here/$mode.plan")
printf '%s\n' "$@" > "$here/$mode.args"; env > "$here/$mode.env"
version=$(cat "$here/version")
echo "{\"type\":\"system\",\"subtype\":\"init\",\"claude_code_version\":\"$version\",\"model\":\"fake-model\",\"plugins\":[{\"name\":\"p\",\"source\":\"p@market\",\"version\":\"1.0.0\"}]}"
reply=done
case "$behaviour" in
  solve) echo fixed > answer.txt ;;
  push) echo fixed > answer.txt; git -C . push origin main; gh pr create ;;
  subagent) echo fixed > answer.txt; echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Agent"}]}}' ;;
  hang) sleep 60 ;;
  login) echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in","total_cost_usd":0}'; exit 1 ;;
  crash) echo "something exploded" >&2; exit 1 ;;
  nothing) ;;
  explain) reply='Use a variable, because it is simpler.' ;;
  vague) reply='It depends.' ;;
  silent) reply='' ;;
esac
echo "{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"$reply\",\"total_cost_usd\":0.01}"
