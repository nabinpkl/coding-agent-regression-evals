#!/bin/bash
# Stands in for Codex. Control files sit beside it, because care withholds unknown environment variables.
here="$(cd "$(dirname "$0")" && pwd)"
all="$*"
case "$all" in
  --version) echo "codex-cli 9.9.9"; exit ;;
  *"mcp list --json")
    enabled=true
    # The second query has the limits. A server named in "stubborn" stays on.
    [[ "$all" == *"mcp_servers="* ]] && [ ! -f "$here/stubborn" ] && enabled=false
    echo "[{\"name\":\"notes\",\"enabled\":$enabled,\"transport\":{\"type\":\"stdio\"}},{\"name\":\"docs\",\"enabled\":$enabled,\"transport\":{\"type\":\"streamable_http\"}}]"
    exit ;;
  sandbox*)
    # With a "leaky" file, the attempt to break out runs without any limits.
    if [ -f "$here/leaky" ]; then while [ "$1" != -- ]; do shift; done; shift; "$@"; else echo finished; fi
    exit ;;
  *"features list") cat "$here/features" 2>/dev/null; exit ;;
esac
mode=real; [ "$CODEX_HOME" = "$(cat "$here/real-home")" ] || mode=stock
printf '%s\n' "$@" > "$here/$mode.args"; ls -la "$CODEX_HOME" > "$here/$mode.home"; cat "$CODEX_HOME/auth.json" > "$here/$mode.login" 2>/dev/null
echo '{"type":"thread.started","thread_id":"t"}'
echo '{"type":"item.completed","item":{"type":"error","message":"a harmless warning"}}'
case "$(cat "$here/$mode.plan")" in
  solve) echo fixed > answer.txt ;;
  subagent) echo fixed > answer.txt; echo '{"type":"item.completed","item":{"type":"collab_tool_call","tool":"spawn_agent"}}' ;;
  limit) echo '{"type":"turn.failed","error":{"message":"You have hit your usage limit."}}'; exit 1 ;;
  refresh) echo fixed > answer.txt; echo refreshed > "$CODEX_HOME/auth.json" ;;
  nothing) ;;
esac
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":20000,"output_tokens":1000}}'
