# Railway isolated review frontend — local preparation

Prepared 23 November 2026. **NO-GO for deployment until the authorization gates below clear.**
No service, domain, variable, secret, deployment or remote source was changed. Retain the
completed backend audit and the operator's Neon migration/schema/grant results; do not
repeat them. The backend's 14 pending changes and seven staged variables remain untouched.

## Sealing: what is and is not established

All seven names exist in the pending backend patch. Its entries have a `value` field but
no `isSealed` field. The API's `Variable.isSealed: Boolean!` field is available through
`environment.variables.edges.node`, but that connection contains installed variables;
the seven pending additions are absent. `EnvironmentPatch` has no separate seal-metadata
field. Neither encrypted patch values nor absence from `railway variable list` proves
that a pending variable is sealed. Do not request decrypted patches to investigate this.

The already-corrected local verifier rejects absent metadata with
`STAGED_SEAL_METADATA_UNAVAILABLE`; missing names and explicit unsealed values have
separate rejection codes. It requires boolean `true` before claiming sealing. Do not
rerun the staging script, replace the guard with a name-only check, or apply changes just
to obtain installed metadata. No further verifier change is needed in this preparation.

Read-only manual confirmation:

1. Open Railway project **zoological-wholeness**, select environment **production**,
   then the **commercehub** service and its **Variables** tab.
2. Inspect these seven names in the pending/staged variable view, without revealing,
   editing, copying, exporting or opening the Raw Editor:
   `DEMO_DATABASE_HOST`, `DEMO_DATABASE_URL`, `DEMO_SERVICE_SHARED_SECRET`,
   `DEMO_SESSION_SECRET`, `DEMO_RAZORPAY_KEY_ID`, `DEMO_RAZORPAY_KEY_SECRET`,
   `DEMO_RAZORPAY_WEBHOOK_SECRET`.
3. Open the pending-change review without applying it. For each name, require an
   **explicit sealed status**, or an indicator whose tooltip explicitly identifies
   sealing. Record only the name and status. A masked field or ordinary eye icon is
   not proof. Do not click an eye/reveal control.
4. If necessary, inspect the row's three-dot menu without selecting an action. If it
   offers **Seal**, do not click it: this is a mutation, not confirmation. Record the
   status as unconfirmed unless the pending view explicitly proves it is already sealed.
5. If pending entries have no explicit sealing status, stop. Ask Railway support to
   confirm the pending patch's seal flags using project/environment/service identifiers
   and the seven names only. Do not send values, screenshots containing values, or raw
   API payloads. If flags are absent/false, remediation requires separate authorization;
   this task does not authorize it. Do not click Deploy, Apply, Seal or Save.

The documented seal operation is the variable's three-dot menu → **Seal**; this runbook
does **not** authorize that operation. See [Railway variables](https://docs.railway.com/variables#sealed-variables).

## Proposed separate service settings

Use a new **empty, unconnected** service, proposed name `commercehub-demo-review`, in
the same project/environment. Do not duplicate `commercehub`: that risks inheriting
backend variables. Service creation and domain assignment each require explicit approval.
Attach source only when an ensuing build/deployment is separately authorized; GitHub
connection can trigger a build. Leave autodeploy disabled.

`services/demo/review-railway.settings.json` is a **dashboard settings proposal**, not a
Railway auto-discovered configuration file or a mutation payload. Apply its values only
to the future frontend service after approval. Do not select it as a Railway config file.

| Setting | Exact proposal |
| --- | --- |
| Source repository | Existing `Aman786-arch/commercehub` GitHub repository |
| Source branch | `demo-railway`; baseline `3912608`, followed by a separately approved commit containing this preparation |
| Root directory | `/` |
| Builder | Dockerfile |
| Dockerfile | `services/demo/ReviewFrontend.Dockerfile` |
| Custom build command | Empty; existing Dockerfile performs the guarded build |
| Custom start command | `node --import tsx services/demo/review-railway-server.mjs` |
| Pre-deploy command | Empty; no migrations, grants or seeds |
| Healthcheck | `/healthz`, timeout `300` seconds |
| Listener / ingress target | `0.0.0.0:8080` / target port `8080` |
| Public networking | New Railway-generated HTTPS domain, assigned only after approval; no TCP proxy |
| Replicas | One regional replica, one region |
| Restart | On failure, maximum `3` retries |
| Serverless/sleep | Disabled |
| Volumes / DB add-ons / shared variable groups | None |
| Autodeploy | Disabled; no PR environment or Vercel configuration changes |

The existing Dockerfile's legacy CMD remains loopback/Nginx-compatible. Railway must
use the custom start above: merely changing `PORT` would leave that CMD on loopback
port 3000 and omit its Nginx restrictions. The new entrypoint serves the existing
reviewed Next application after checking runtime isolation. It reuses `allowedDemoRoute`
from the application, permits `/demo` and its static/images assets, denies all production
routes, and restricts the image optimizer to review images. It preserves database socket
blocking and requires the independently pinned, previously audited backend HTTPS origin.
No product UI or payment implementation was rebuilt or changed.

Health means Next has prepared and the listener is ready. It does not call the backend,
database or provider and does not claim end-to-end payment readiness.

## Future frontend variables — proposal only

All are service-scoped. No runtime values are Docker build arguments. Do not import the
backend's environment or attach its secret group. Railway-injected metadata is automatic.

| Name | Required value/source after approval |
| --- | --- |
| `RAILWAY_DOCKERFILE_PATH` | `services/demo/ReviewFrontend.Dockerfile` |
| `NODE_ENV` | `production` |
| `PORT` | `8080` |
| `COMMERCEHUB_PAYMENTS_ENABLED` | Exactly `false` |
| `NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED` | Exactly `false` |
| `DEMO_BACKEND_ORIGIN` | `${{commercehub.DEMO_SERVICE_ORIGIN}}`; must resolve to the existing audited backend origin pinned in `review-railway-policy.mjs` |
| `DEMO_STOREFRONT_ORIGIN` | `https://${{RAILWAY_PUBLIC_DOMAIN}}`, once that real frontend domain has been assigned |
| `DEMO_SERVICE_SHARED_SECRET` | Reference `${{commercehub.DEMO_SERVICE_SHARED_SECRET}}` to the existing backend value, with frontend secret protection; never extract, print, regenerate or overwrite the backend value |

`NODE_OPTIONS=--import=./services/demo/block-database.mjs` is already set by the image;
leave it intact. The entrypoint also imports the blocker directly. It refuses any
database/provider variables, backend-only demo variables, Vercel variables, public
demo secrets, payment flags other than exactly `false`, and an origin other than this
service's generated HTTPS domain. Do not install `DATABASE_URL`, `DIRECT_URL`, `PG*`,
schema-owner or Razorpay credentials, `DEMO_SERVICE_ORIGIN`, `DEMO_SERVICE_RUNTIME`,
`DEMO_SESSION_SECRET`, production auth/email credentials, or `NEXT_PUBLIC_DEMO_*`.

[Railway reference variables](https://docs.railway.com/variables#reference-variables)
support service-to-service references. Confirm Railway can resolve the existing sealed
hop-secret reference for the new service without revealing its value. Do not infer that
copying or CLI-exporting a sealed secret is possible. If the reference is unsupported
or unavailable for the pending source, stop for provider confirmation; no rotation or
backend secret overwrite is authorized. Runtime fails closed if no usable secret resolves.
Use the same explicit sealing confirmation standard for the new frontend secret/reference.

## Exact future backend correction

After the frontend service's actual HTTPS domain exists, propose **one non-secret backend
change**: set `DEMO_STOREFRONT_ORIGIN` to that exact frontend HTTPS origin, with no path
or trailing slash. It must match the resolved frontend `DEMO_STOREFRONT_ORIGIN`.

Preserve `DEMO_SERVICE_ORIGIN`, all seven existing staged demo variables, and both false
payment flags. Do not add frontend configuration to Vercel, change GitHub `master`,
or use the current public storefront as the isolated review origin. No guessed domain
is supplied here. Expect the pending-change count to change only after separately
authorized new service configuration and this origin correction.

## Focused validation and authorization sequence

Focused command (offline fixtures and loopback HTTP only):

```text
node --import tsx --test services/demo/review-railway.test.mjs
```

Result: **7/7 passed**, covering runtime credential/payment/origin rejection, exact existing
API route methods, traversal and image-optimizer restrictions, loopback HTTP health/host/
header/body checks, database socket blocking, and Docker-context/settings wiring.
Docker is unavailable locally; no image build, new Next build, hosted check, or payment
test was run. Prior backend and sealing-verifier tests were not repeated.

Smallest separately authorized sequence:

1. Complete read-only sealing confirmation above. Uncertain sealing remains NO-GO.
2. Approve publishing the reviewed local files to `demo-railway` only. First ensure a
   push cannot trigger existing Railway builds or Vercel production; no automatic push
   is authorized. Record the new commit: `3912608` does not contain this adapter.
3. Approve creating the empty review service and assigning its real HTTPS domain,
   without connecting source or deploying. Record that actual origin.
4. Approve configuring only that service with the settings/references above and the
   single backend origin correction. Do not touch the seven backend secrets. Confirm
   frontend reference resolution/sealing without exposing values. Source connection
   must wait for build/deployment authorization if it would trigger a build.
5. Review only the new/different pending settings and source revision. Once sealing,
   exact origins and source availability are established, report
   **GO — AWAITING EXPLICIT DEPLOYMENT APPROVAL**. Separately authorize the image builds,
   source attachment and application of those scoped changes. Require successful image
   builds and health checks before claiming a successful deployment; no backend health
   result or local fixture test establishes hosted checkout/payment success.

References: [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles),
[healthchecks](https://docs.railway.com/deployments/healthchecks).
