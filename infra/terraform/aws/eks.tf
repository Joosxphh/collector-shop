# Rôles IAM du Learner Lab : leur création est interdite, ils sont trouvés par motif.
data "aws_iam_roles" "cluster" {
  name_regex = var.cluster_role_pattern
}

data "aws_iam_roles" "node" {
  name_regex = var.node_role_pattern
}

locals {
  cluster_role_arn = one(data.aws_iam_roles.cluster.arns)
  node_role_arn    = one(data.aws_iam_roles.node.arns)
}

resource "aws_eks_cluster" "this" {
  name     = var.name
  version  = var.kubernetes_version
  role_arn = local.cluster_role_arn

  vpc_config {
    subnet_ids = aws_subnet.public[*].id
    # API publique, limitée aux adresses de admin_cidrs : sans VPN ni bastion (budget du
    # Learner Lab), le poste de l'opérateur et up.sh n'ont pas d'autre accès au cluster.
    #trivy:ignore:AWS-0040
    endpoint_public_access  = true
    endpoint_private_access = true
    public_access_cidrs     = var.admin_cidrs
  }

  # Entrées d'accès EKS : le rôle qui crée le cluster (session du Learner Lab) en est
  # administrateur, sans ConfigMap aws-auth.
  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = true
  }

  # vpc-cni, kube-proxy et CoreDNS sont gérés comme addons EKS ci-dessous.
  bootstrap_self_managed_addons = false

  lifecycle {
    precondition {
      condition     = length(data.aws_iam_roles.cluster.arns) == 1
      error_message = "Un seul rôle doit correspondre à cluster_role_pattern."
    }
    precondition {
      condition     = length(data.aws_iam_roles.node.arns) == 1
      error_message = "Un seul rôle doit correspondre à node_role_pattern."
    }
  }
}

# Version d'addon par défaut pour la version de Kubernetes du cluster.
data "aws_eks_addon_version" "this" {
  for_each = toset(concat(["vpc-cni", "kube-proxy", "coredns"], var.enable_ebs_csi ? ["aws-ebs-csi-driver"] : []))

  addon_name         = each.key
  kubernetes_version = var.kubernetes_version
}

# Réseau des pods et application des NetworkPolicy (agent eBPF du VPC CNI) : sans
# enableNetworkPolicy, les NetworkPolicy du chart seraient ignorées.
resource "aws_eks_addon" "vpc_cni" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "vpc-cni"
  addon_version               = data.aws_eks_addon_version.this["vpc-cni"].version
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"
  configuration_values = jsonencode({
    enableNetworkPolicy = "true"
  })
}

resource "aws_eks_addon" "kube_proxy" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "kube-proxy"
  addon_version               = data.aws_eks_addon_version.this["kube-proxy"].version
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"
}

# Nœuds : étiquettes sur les instances et leurs disques (le node group ne les propage pas),
# IMDSv2 obligatoire.
# Adresse IPv4 publique des nœuds (sous-réseaux publics) : sans NAT Gateway, c'est leur seul
# accès sortant (images GHCR, API EKS). Rien n'entre sans y être autorisé par le groupe de
# sécurité du cluster (trafic du cluster et du répartiteur de charge uniquement).
resource "aws_launch_template" "node" { # NOSONAR adresse publique requise sans NAT Gateway, entrées filtrées par le groupe de sécurité
  name_prefix = "${var.name}-node-"

  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size           = var.node_disk_gib
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
    # 2 sauts : les pods (pilote EBS CSI, si activé) peuvent lire les identifiants du nœud.
    http_put_response_hop_limit = 2
  }

  dynamic "tag_specifications" {
    for_each = ["instance", "volume", "network-interface"]
    content {
      resource_type = tag_specifications.value
      tags          = merge(local.tags, { Name = "${var.name}-node" })
    }
  }
}

resource "aws_eks_node_group" "default" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "${var.name}-default"
  node_role_arn   = local.node_role_arn
  subnet_ids      = aws_subnet.public[*].id
  ami_type        = "AL2023_x86_64_STANDARD"
  capacity_type   = "ON_DEMAND"
  instance_types  = [var.instance_type]

  scaling_config {
    min_size     = var.node_count.min
    desired_size = var.node_count.desired
    max_size     = var.node_count.max
  }

  update_config {
    max_unavailable = 1
  }

  launch_template {
    id      = aws_launch_template.node.id
    version = aws_launch_template.node.latest_version
  }

  # Les nœuds ne deviennent prêts qu'avec le réseau des pods.
  depends_on = [aws_eks_addon.vpc_cni, aws_eks_addon.kube_proxy]

  lifecycle {
    # Nombre de nœuds ajustable à la main (aws eks update-nodegroup-config) sans dérive.
    ignore_changes = [scaling_config[0].desired_size]
  }
}

# CoreDNS et le pilote EBS CSI ont besoin de nœuds pour démarrer.
resource "aws_eks_addon" "coredns" {
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "coredns"
  addon_version               = data.aws_eks_addon_version.this["coredns"].version
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"

  depends_on = [aws_eks_node_group.default]
}

resource "aws_eks_addon" "ebs_csi" {
  count = var.enable_ebs_csi ? 1 : 0

  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = "aws-ebs-csi-driver"
  addon_version               = data.aws_eks_addon_version.this["aws-ebs-csi-driver"].version
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"

  depends_on = [aws_eks_node_group.default]
}
