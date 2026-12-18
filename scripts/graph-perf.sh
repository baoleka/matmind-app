#!/bin/sh
# npm run graph:perf [-- --rebaseline]: the bundle half, the runtime half on a
# VITE_SMOKE build (args go to it), then a PRODUCTION build back in dist/client
# whatever the result (SPEC §13); that last build clears VITE_SMOKE, and every
# build pins NODE_ENV=production, as scripts/smoke.sh explains. Exit: the
# runtime half's status when it fails (its build's, when that failed), else the
# bundle half's (0, or 2 for the size budgets alone), or 1 when the production
# build fails. Its one argument is --rebaseline: any other fails the run with 1
# before it builds anything (--bundle-only would have measured the smoke build
# as the production one). Without the `--`, npm takes such a flag as its own
# config and hands over npm_config_<name> instead, its value trimmed (a
# lowercase false or null arrives empty, undefined leaves it unset): a value
# that is empty, or false, 0, no, off or null in any case, leaves it unset;
# any other sets it (--rebaseline=1 too). --rebaseline is honoured,
# --bundle-only refused, as when they come as arguments. A misspelt flag
# without the `--` arrives as npm_config_<typo>, which this script cannot tell
# from npm's own config: the run goes ahead without it.
set_flag() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    '' | false | 0 | no | off | null) return 1 ;;
    *) return 0 ;;
  esac
}
if set_flag "$npm_config_bundle_only"; then
  echo "graph:perf: the bundle half alone is npm run graph:perf:bundle" >&2
  exit 1
fi
if set_flag "$npm_config_rebaseline"; then
  set -- "$@" --rebaseline
fi
for arg in "$@"; do
  if [ "$arg" != --rebaseline ]; then
    echo "graph:perf: unknown argument $arg (the bundle half alone: npm run graph:perf:bundle)" >&2
    exit 1
  fi
done
npm run graph:perf:bundle
bundle=$?
if NODE_ENV=production VITE_SMOKE=1 vite build && node scripts/graph-perf.mjs --runtime "$@"; then
  status=$bundle
else
  status=$?
fi
NODE_ENV=production VITE_SMOKE= vite build --logLevel warn || exit 1
exit $status
