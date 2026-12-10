#!/usr/bin/env bash
# Run TLC on every model config and check each gives the expected result.
#   <Model>.ok.cfg      must pass with no error
#   <Model>.<x>.cfg     a deliberately broken design; must fail on the invariant
#                       named in EXPECT below, which shows the check can fail
# Usage: TLA2TOOLS=/path/to/tla2tools.jar spec/tla/check.sh
set -u
cd "$(dirname "$0")"
JAR="${TLA2TOOLS:-/c/tools/toolbox/tla2tools.jar}"
META="$(mktemp -d)"
trap 'rm -rf "$META"' EXIT

declare -A EXPECT=(
  [RunLimits.nonatomic]=ConcurrentLimit
  [RunLimits.noreconcile]=IdempotentStart
  [RunLimits.noreconcile_limit]=ConcurrentLimit
  [Outbox.nonatomic]=NotificationKept
  [Outbox.unfenced]=SentNeverResent
  [TapeDedupe.checktheninsert]=TradeStoredOnce
  [TapeDedupe.txpoolkey]=NoTradeDropped
)

status=0
for cfg in *.cfg; do
  name="${cfg%.cfg}"
  model="${name%%.*}"
  out="$(java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -deadlock -workers auto \
           -metadir "$META/$name" -config "$cfg" "$model.tla" 2>&1)"
  states="$(grep -oE '[0-9,]+ distinct states found' <<<"$out" | head -1)"
  violated="$(grep -oE 'Invariant [A-Za-z]+ is violated' <<<"$out" | awk '{print $2}' | head -1)"
  if grep -q "Model checking completed. No error has been found" <<<"$out"; then
    result="pass"
  elif [[ -n "$violated" ]]; then
    result="violates $violated"
  else
    result="ERROR"
  fi
  want="${EXPECT[$name]:-pass}"
  [[ "$want" != pass ]] && want="violates $want"
  if [[ "$result" == "$want" ]]; then mark="ok  "; else mark="FAIL"; status=1; fi
  printf '%s %-30s %-32s %s\n' "$mark" "$name" "$result" "$states"
  if [[ "$result" == ERROR ]]; then
    grep -vE '^(Parsing|Semantic|Starting|Computing|Implied|Finished|Progress|The depth|The average|Running|TLC2|Checking|Model checking)' <<<"$out" | head -20
  fi
done
exit $status
