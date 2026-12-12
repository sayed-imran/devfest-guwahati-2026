# DevFest Guwahati 2026: From Code to Cluster

Workshop kit for the Student Track (13 Dec 2026, The Hotel Palacio, Khanapara).

Students register on a themed web page, and behind the scenes each one gets a sandboxed Kubernetes
namespace and a downloadable kubeconfig. They never touch Google Cloud accounts or IAM. Then they
containerize **Chai Catch**, a small browser game, and deploy it to the shared GKE cluster.

```
portal/     Cloud Run registration service (FastAPI + static UI)
cluster/    one-time cluster RBAC + admission policies
game/       Chai Catch: the app students build and deploy (+ the student lab guide)
scripts/    setup-gke · deploy-portal · publish-game-image · local-kind · cleanup
```

## How it works

```
 student ──► Cloud Run: devfest-portal ──(Google SA token)──► GKE API server
                                                             │
          ◄── kubeconfig (SA token, no gcloud needed) ◄──────┤ creates in dfg-<name>-<hash>:
                                                             │   Namespace (PSA baseline, warn restricted)
                                                             │   ServiceAccount "student"
                                                             │   RoleBinding → ClusterRole devfest-student
                                                             │   ResourceQuota (1 Deployment, 1 Service,
                                                             │     0 NodePort/LB, 3 pods, 250m CPU / 512Mi)
                                                             │   LimitRange (default 50m/64Mi; max 250m/256Mi)
                                                             │   NetworkPolicy (same-namespace ingress only)
                                                             └── TokenRequest (expiring token, 48h)
```

* **Idempotent:** the namespace is keyed on a hash of the email. Registering again returns the same
  namespace with a fresh token, which is how students recover a lost kubeconfig or an expired token.
* **No database:** names and emails live as annotations on the namespace. Registration open/closed
  and the workshop code live in the ConfigMap `devfest-system/devfest-settings`, which the admin
  portal edits live (the student portal re-reads it every ~10s).

## Admin portal

Same code with `APP_MODE=admin`. Sign in with a username and password to get:

* **Live overview:** registrations, healthy / progressing / failing / not-deployed apps, and
  per-node CPU, memory and pod usage, refreshed every 10s.
* **Per-student actions:** pods, events and logs; restart the app; issue a fresh kubeconfig;
  reset the namespace (delete their objects but keep their access); delete the student.
* **Registration controls:** open/close registration and change the workshop code, with no redeploy.

Run it on your laptop (easiest; binds to `127.0.0.1` and uses your own gcloud login):

```bash
./scripts/admin-local.sh            # http://localhost:8081, user "admin", password: cat .local/admin-password
```

Or as a Cloud Run service with its own locked-down identity (`./scripts/deploy-admin.sh`). There the
password hash and session key live in Secret Manager. The `devfest-admin` identity reads cluster-wide
(never Secrets or ConfigMaps) and writes only to workshop namespaces plus the settings ConfigMap,
enforced by the `devfest-admin-scope` admission policy. Change the password with
`ADMIN_PASSWORD='…' ./scripts/deploy-admin.sh`.

### Security model

| Who | Can do | Enforced by |
|---|---|---|
| Student | CRUD Deployments, Services, ConfigMaps, Secrets; read/delete pods, logs, exec, port-forward; read-only on the rest of their namespace | `devfest-student` ClusterRole bound per namespace |
| Student | at most 1 Deployment, 1 Service, 250m CPU / 512Mi requested, 250m / 256Mi per container; no PVCs, no HPAs | ResourceQuota + LimitRange |
| Student | Deployments run 1 replica (also blocks `kubectl scale`) | ValidatingAdmissionPolicy `devfest-single-replica` |
| Student | Services must be ClusterIP | ValidatingAdmissionPolicy `devfest-clusterip-only` (+ quota) |
| Portal | create namespaces + the 6 objects above, mint tokens, bind *only* `devfest-student` | `devfest-provisioner` ClusterRole; IAM is just `roles/container.clusterViewer` |
| Portal | only inside namespaces labelled `devfest.gdg/managed=true` (so it can't mint tokens in `kube-system`) | ValidatingAdmissionPolicy `devfest-provisioner-scope` |

The public URL is gated by a shared **workshop code** that you put on a slide, plus a per-IP rate limit.

## Rehearse locally (kind, no cloud)

```bash
REGISTRATION_CODE=brahmaputra ./scripts/local-kind.sh                # student portal :8080
APP_MODE=admin ADMIN_PASSWORD=dev ./scripts/local-kind.sh            # admin portal   :8081
# → http://localhost:8080
```

This runs the portal with its own restricted ServiceAccount, so it exercises the same RBAC as
production. Kubeconfigs are written to `.local/` and `~/.kube/config` is never touched. For kind, load
the game image with `kind load docker-image chai-catch:v1 --name devfest-local`.

## Production on GCP

```bash
gcloud config set project <your-project>
./scripts/setup-gke.sh                              # cluster + SA + RBAC + policies (~8 min)
REGISTRATION_CODE=brahmaputra ./scripts/deploy-portal.sh
docker login && ./scripts/publish-dockerhub-image.sh  # default image in game/k8s/02-deployment.yaml
./scripts/publish-game-image.sh                     # optional second copy in Artifact Registry
```

Defaults are in `scripts/env.sh`: `asia-south1-a`, a Standard zonal cluster with e2-standard-4 nodes
autoscaling 2→10, and Dataplane V2 for NetworkPolicy. Override them with env vars, e.g.
`MAX_NODES=15 ./scripts/setup-gke.sh`. The setup also adds a 4-day maintenance exclusion, so GKE
won't upgrade mid-workshop.

### Portal configuration (Cloud Run env vars)

| Var | Default | |
|---|---|---|
| `GKE_PROJECT` / `GKE_LOCATION` / `GKE_CLUSTER` | from scripts | when unset, the portal uses the local kubeconfig |
| `REGISTRATION_CODE` | (none) | fallback only; the live code is in the `devfest-settings` ConfigMap |
| `APP_MODE` | `portal` | `admin` serves the instructor dashboard instead |
| `TOKEN_TTL_HOURS` | 48 | student token lifetime (GKE caps it at 48h; the UI shows the real expiry) |
| `QUOTA_DEPLOYMENTS`, `QUOTA_SERVICES`, `QUOTA_PODS`, `QUOTA_REQUESTS_CPU`, `QUOTA_REQUESTS_MEMORY` | 1, 1, 3, 250m, 512Mi | per-namespace quota (sized for ~150 students on 3 nodes) |
| `NAMESPACE_PREFIX` | `dfg` | |
| `RATE_LIMIT_PER_MIN` | 12 | registrations per IP per instance |

### Day-of checklist

- [ ] Register a test student from your phone over the venue Wi-Fi, then `kubectl get all` with that kubeconfig.
- [ ] Students on Apple Silicon must build with `--platform linux/amd64`. It's in the lab guide; say it out loud too.
- [ ] Put the portal URL + workshop code + fallback image name on one slide.
- [ ] Keep the admin portal open (`./scripts/admin-local.sh`) to watch headcount and spot failing apps.
- [ ] Close registration from the admin portal once everyone's in.
- [ ] Watch capacity: `kubectl top nodes` (with `KUBECONFIG=.local/gke-admin-kubeconfig.yaml`).

### After the event

```bash
./scripts/cleanup.sh          # delete all student namespaces
./scripts/cleanup.sh --all    # ...and the portal, cluster and service account
```
