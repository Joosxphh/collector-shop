#!/usr/bin/env bash
# Détruit les environnements staging et production sur EKS et vérifie qu'il ne reste rien de facturé.
# Documentation : docs/deploiement-aws.md.
#
#  1. supprime ce que Kubernetes a créé dans AWS, que Terraform ne connaît pas : répartiteurs
#     de charge des Services LoadBalancer et volumes persistants (sinon le VPC ne se détruit
#     pas : sous-réseaux et groupes de sécurité encore utilisés) ;
#  2. terraform destroy ;
#  3. vérifie qu'il ne reste ni instance EC2, ni répartiteur de charge, ni volume EBS, ni
#     adresse IP élastique.
#
# Usage : infra/aws/down.sh
set -euo pipefail
# shellcheck source=infra/aws/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

for cmd in aws terraform kubectl helm jq; do
  command -v "${cmd}" >/dev/null || fail "commande manquante : ${cmd}"
done
require_aws_session
tf init -input=false >/dev/null

CLUSTER_NAME="$(tf output -raw cluster_name 2>/dev/null || true)"
VPC_ID="$(tf output -raw vpc_id 2>/dev/null || true)"
if [[ -z "${VPC_ID}" ]]; then
  echo "Aucun environnement dans l'état Terraform : vérification seule."
fi

# Répartiteurs de charge du VPC (NLB/ALB et Classic), créés par le contrôleur de service d'EKS.
vpc_load_balancers() {
  aws elbv2 describe-load-balancers \
    --query "LoadBalancers[?VpcId=='${VPC_ID}'].LoadBalancerArn" --output text
}
vpc_classic_load_balancers() {
  aws elb describe-load-balancers \
    --query "LoadBalancerDescriptions[?VPCId=='${VPC_ID}'].LoadBalancerName" --output text
}

if [[ -n "${CLUSTER_NAME}" ]] &&
  aws eks describe-cluster --name "${CLUSTER_NAME}" >/dev/null 2>&1; then
  aws eks update-kubeconfig --region "${AWS_REGION}" --name "${CLUSTER_NAME}" --alias "${CONTEXT}" >/dev/null

  log "Ressources AWS créées par Kubernetes"
  # Les Applications Argo CD emportent leurs ressources (finalizer), dont la Gateway, donc le
  # Service LoadBalancer du proxy Envoy : supprimer le Service seul ne suffirait pas, Envoy
  # Gateway le recréerait. À défaut d'Argo CD (finalizer bloqué), les Gateways sont supprimées
  # directement.
  if ! k -n argocd delete applications.argoproj.io --all --wait=true --timeout=5m 2>/dev/null; then
    for app in $(k -n argocd get applications.argoproj.io -o name 2>/dev/null); do
      k -n argocd patch "${app}" --type merge -p '{"metadata":{"finalizers":null}}' >/dev/null || true
    done
  fi
  for namespace in staging production; do
    # Release Helm d'avant Argo CD, s'il en reste une.
    helm uninstall "${RELEASE}" --kube-context "${CONTEXT}" -n "${namespace}" --wait 2>/dev/null || true
    k -n "${namespace}" delete gateways.gateway.networking.k8s.io --all --wait=true --timeout=3m 2>/dev/null || true
  done
  # Autres Services LoadBalancer éventuels, tous namespaces.
  k get services -A -o json |
    jq -r '.items[] | select(.spec.type == "LoadBalancer") | "\(.metadata.namespace) \(.metadata.name)"' |
    while read -r namespace name; do
      k -n "${namespace}" delete service "${name}" --wait=false
    done
  # Volumes : RabbitMQ (l'opérateur garde ses PVC), puis toutes les PVC. Avec local-path, ce
  # sont des répertoires des nœuds ; avec le pilote EBS CSI, des volumes EBS.
  k delete rabbitmqcluster --all -A --wait=true --timeout=3m 2>/dev/null || true
  k delete pvc --all -A --wait=true --timeout=5m || true
  for _ in $(seq 1 60); do
    [[ -z "$(k get pv -o name 2>/dev/null)" ]] && break
    sleep 5
  done
else
  echo "Cluster injoignable ou absent : nettoyage par l'API AWS seulement."
fi

if [[ -n "${VPC_ID}" ]]; then
  log "Répartiteurs de charge du VPC"
  # Filet de sécurité : cluster déjà inaccessible, ou contrôleur trop lent.
  for _ in $(seq 1 60); do
    lbs="$(vpc_load_balancers)"
    classic="$(vpc_classic_load_balancers)"
    [[ -z "${lbs}${classic}" ]] && break
    for arn in ${lbs}; do aws elbv2 delete-load-balancer --load-balancer-arn "${arn}" || true; done
    for name in ${classic}; do aws elb delete-load-balancer --load-balancer-name "${name}" || true; done
    sleep 10
  done
  # Groupes de sécurité créés par Kubernetes pour les répartiteurs (k8s-*), hors Terraform.
  for sg in $(aws ec2 describe-security-groups --filters "Name=vpc-id,Values=${VPC_ID}" \
    --query "SecurityGroups[?starts_with(GroupName, 'k8s-')].GroupId" --output text); do
    retry 12 10 aws ec2 delete-security-group --group-id "${sg}" || true
  done
  echo "aucun répartiteur de charge restant dans le VPC"
fi

log "terraform destroy"
tf destroy -input=false -auto-approve

log "Vérification : ressources facturées restantes (${AWS_REGION})"
FAILED=0
# remaining <description> <commande aws...> : affiche et compte ce qui reste.
remaining() {
  local description="$1" found
  shift
  found="$("$@" 2>/dev/null | tr -s '\t\n' ' ' | sed 's/ *$//')"
  if [[ -z "${found}" || "${found}" == "None" ]]; then
    printf '  OK    %-48s aucun\n' "${description}"
  else
    printf '  RESTE %-48s %s\n' "${description}" "${found}"
    FAILED=$((FAILED + 1))
  fi
}
TAG_FILTER="Name=tag:Projet,Values=collector-shop"
remaining "Cluster EKS" aws eks list-clusters --query "clusters[?@=='${CLUSTER_NAME:-collector}']" --output text
remaining "Instances EC2 du projet (non terminées)" aws ec2 describe-instances \
  --filters "${TAG_FILTER}" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text
remaining "Instances EC2 des nœuds EKS" aws ec2 describe-instances \
  --filters "Name=tag:eks:cluster-name,Values=${CLUSTER_NAME:-collector}" \
  "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].InstanceId' --output text
remaining "Répartiteurs de charge (NLB, ALB)" aws elbv2 describe-load-balancers \
  --query 'LoadBalancers[].LoadBalancerName' --output text
remaining "Répartiteurs de charge Classic" aws elb describe-load-balancers \
  --query 'LoadBalancerDescriptions[].LoadBalancerName' --output text
remaining "Volumes EBS du projet" aws ec2 describe-volumes --filters "${TAG_FILTER}" \
  --query 'Volumes[].VolumeId' --output text
remaining "Volumes EBS créés par Kubernetes" aws ec2 describe-volumes \
  --filters "Name=tag-key,Values=kubernetes.io/cluster/${CLUSTER_NAME:-collector}" \
  --query 'Volumes[].VolumeId' --output text
remaining "Volumes EBS non attachés" aws ec2 describe-volumes --filters Name=status,Values=available \
  --query 'Volumes[].VolumeId' --output text
remaining "Adresses IP élastiques" aws ec2 describe-addresses --query 'Addresses[].PublicIp' --output text
remaining "NAT Gateways" aws ec2 describe-nat-gateways --filter Name=state,Values=pending,available \
  --query 'NatGateways[].NatGatewayId' --output text
remaining "VPC du projet" aws ec2 describe-vpcs --filters "${TAG_FILTER}" --query 'Vpcs[].VpcId' --output text

echo
[[ "${FAILED}" -eq 0 ]] || fail "${FAILED} type(s) de ressources encore présents : à supprimer à la main"
echo "Rien de facturé ne reste pour ce projet."
