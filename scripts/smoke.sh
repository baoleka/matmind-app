#!/bin/sh
# npm run smoke [-- args]: the VITE_SMOKE build, the browser smoke (args go to
# it), then a PRODUCTION build back in dist/client whatever the result (SPEC
# §13), so a bare `wrangler deploy` never ships the smoke hooks. That last
# build clears VITE_SMOKE: an empty value beats an exported shell variable and
# .env.local alike (Vite's loadEnv). Both builds pin NODE_ENV=production, which
# a shell or a .env file could otherwise turn into React's development build.
# Exit: the smoke's status (its build's, when that failed), or 1 when the
# production build fails. A run killed mid-way (Ctrl-C) skips the rebuild.
NODE_ENV=production VITE_SMOKE=1 vite build && node scripts/smoke.mjs "$@"
status=$?
NODE_ENV=production VITE_SMOKE= vite build --logLevel warn || exit 1
exit $status
