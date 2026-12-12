# Chai Catch: From Code to Cluster lab

Catch the tea leaves, dodge the bugs, and ship the game to a real Kubernetes cluster.

You need **Docker** and **kubectl** on your laptop. That's all: no cloud account.

---

## 1. Get your cluster access

1. Open the workshop portal (link on the screen), fill in your name, email and the workshop code.
2. Your kubeconfig downloads automatically. Point kubectl at it:

   ```bash
   export KUBECONFIG=~/Downloads/kubeconfig-<your-namespace>.yaml     # macOS / Linux
   $env:KUBECONFIG = "$HOME\Downloads\kubeconfig-<your-namespace>.yaml"  # Windows PowerShell
   ```

3. Look around:

   ```bash
   kubectl auth whoami          # you are a ServiceAccount, not a person!
   kubectl auth can-i --list    # what RBAC allows you to do
   kubectl describe quota       # what the ResourceQuota allows you to use
   kubectl get all
   ```

Lost the file or token expired? Register again with the **same email** to get a fresh one for the same namespace.

## 2. Build and run the container locally

```bash
cd game
docker build -t chai-catch:v1 .
docker run --rm -p 8080:8080 chai-catch:v1
# open http://localhost:8080
```

> `--platform linux/amd64` matters on Apple Silicon Macs: the cluster's nodes are x86. Without it
> your pods crash with `exec format error`.

## 3. Push the image somewhere the cluster can pull it

**Option A: ttl.sh (no account; the image is public and deleted after 24h)**

```bash
IMAGE=ttl.sh/chai-catch-$(whoami)-$RANDOM:24h
docker tag chai-catch:v1 $IMAGE
docker push $IMAGE
echo $IMAGE      # copy this
```

**Option B: Docker Hub (free account)**

```bash
docker login
IMAGE=docker.io/<your-username>/chai-catch:v1
docker tag chai-catch:v1 $IMAGE && docker push $IMAGE
```

**Option C: no Docker, or the build/push isn't working?** Skip this step. `k8s/02-deployment.yaml`
already points at a ready-made image, `docker.io/sayedimran/chai-catch:v1`.

## 4. Deploy

If you pushed your own image, edit `k8s/02-deployment.yaml` and set `image:` to your `$IMAGE`.
Otherwise leave the file as it is. Then:

```bash
kubectl create secret generic chai-catch-secret --from-literal=reset-token=$(openssl rand -hex 8)
kubectl apply -f k8s/01-configmap.yaml -f k8s/02-deployment.yaml -f k8s/03-service.yaml
kubectl rollout status deployment/chai-catch
kubectl get pods -o wide

kubectl port-forward svc/chai-catch 8080:80     # port 8080 busy? use e.g. 9090:80
# open http://localhost:8080 and look at the "Running on Kubernetes" card under the game:
# your namespace, pod, pod IP and node. Compare it with: kubectl get pods -o wide
```

## 5. Production features, one at a time

**Rolling update and rollback**
```bash
kubectl set env deployment/chai-catch APP_VERSION=v2
kubectl get pods -w      # new pod starts, becomes Ready, *then* the old one stops (maxSurge 1 / maxUnavailable 0)
kubectl rollout history deployment/chai-catch
kubectl rollout undo deployment/chai-catch
```

**ConfigMap-driven config**: change `THEME_COLOR` or `DIFFICULTY` in `01-configmap.yaml`, then
```bash
kubectl apply -f k8s/01-configmap.yaml
kubectl rollout restart deployment/chai-catch    # env vars are read at start-up
```

**Readiness probe**: take one pod out of the Service without killing it
```bash
POD=$(kubectl get pod -l app=chai-catch -o jsonpath='{.items[0].metadata.name}')
kubectl exec $POD -- wget -qO- --post-data= localhost:8080/chaos/unready
kubectl get pods            # READY 0/1, still Running
kubectl get endpoints chai-catch   # empty: the Service sends it no traffic
kubectl exec $POD -- wget -qO- --post-data= localhost:8080/chaos/unready   # toggle back
```

**Liveness probe**: make a pod "hang" and watch Kubernetes restart it
```bash
kubectl exec $POD -- wget -qO- --post-data= localhost:8080/chaos/sick
kubectl get pods -w         # RESTARTS goes 0 → 1 after ~15s
kubectl describe pod $POD   # see the Unhealthy events
```

**Requests, limits and quota**
```bash
kubectl describe quota                 # what you've used vs. what you're allowed
kubectl describe limitrange            # defaults applied to containers that set none
kubectl scale deployment/chai-catch --replicas=3     # denied: 1 replica per student here
kubectl set resources deployment/chai-catch --requests=cpu=500m --limits=cpu=500m   # over the 250m per-container max
kubectl get rs; kubectl get events | grep -i forbidden   # new pod rejected; your old pod keeps serving
kubectl rollout undo deployment/chai-catch
```
In production you'd scale out with more replicas or a HorizontalPodAutoscaler. On this
shared cluster everyone gets one, so there's room for the whole room.

**Secrets**
```bash
kubectl get secret chai-catch-secret -o jsonpath='{.data.reset-token}' | base64 -d   # base64 is NOT encryption
curl -X POST -H "X-Reset-Token: <token>" localhost:8080/api/scores/reset
```

**RBAC and least privilege**: try things you're not allowed to do and read the errors:
```bash
kubectl get pods -n kube-system
kubectl create deployment second --image=nginx       # quota: 1 Deployment
kubectl expose deployment chai-catch --type=NodePort --name=np   # policy: ClusterIP only
kubectl run bare --image=nginx                        # RBAC: no bare pods
```

**Discussion**: save a score, then `kubectl delete pod -l app=chai-catch`. A new pod appears in
seconds, but where did your score go? (Hint: look at the pod name, then think about where the
scores are stored.)

## The app's endpoints

| Path | What it does |
|---|---|
| `/` | the game |
| `/api/info` | config + pod/node/namespace (Downward API) |
| `/api/scores` | in-memory leaderboard (GET / POST) |
| `/api/scores/reset` | POST with `X-Reset-Token` header (value from the Secret) |
| `/healthz` | liveness |
| `/readyz` | readiness: fails during `STARTUP_DELAY_SECONDS` and while shutting down |
| `/chaos/sick` | POST: liveness starts failing |
| `/chaos/unready` | POST: toggles readiness |
