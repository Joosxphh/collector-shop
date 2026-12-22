variable "region" {
  description = "Région AWS (le Learner Lab n'autorise que us-east-1 et us-west-2)."
  type        = string
  default     = "us-east-1"
}

variable "name" {
  description = "Préfixe des noms de ressources et nom du cluster EKS."
  type        = string
  default     = "collector"
}

variable "kubernetes_version" {
  description = "Version de Kubernetes du cluster (aws eks describe-cluster-versions)."
  type        = string
  default     = "1.37"
}

variable "availability_zones" {
  description = "Deux zones de disponibilité où EKS et t3.large sont proposés."
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

variable "vpc_cidr" {
  description = "Plage d'adresses du VPC ; un sous-réseau public /20 par zone."
  type        = string
  default     = "10.40.0.0/16"
}

variable "instance_type" {
  description = "Type des nœuds ; le Learner Lab refuse les types au-delà de *.large."
  type        = string
  default     = "t3.large"
}

variable "node_count" {
  description = "Nombre de nœuds du node group : minimum, souhaité, maximum."
  type = object({
    min     = number
    desired = number
    max     = number
  })
  default = { min = 2, desired = 3, max = 4 }
}

variable "node_disk_gib" {
  description = "Taille du disque racine de chaque nœud (images et volumes local-path)."
  type        = number
  default     = 40
}

# Rôles fournis par le Learner Lab, trouvés par motif : leur nom complet contient un
# identifiant propre au compte, qui ne doit pas figurer dans le dépôt.
variable "cluster_role_pattern" {
  description = "Expression régulière du nom du rôle IAM du plan de contrôle EKS."
  type        = string
  default     = ".*LabEksClusterRole.*"
}

variable "node_role_pattern" {
  description = "Expression régulière du nom du rôle IAM des nœuds."
  type        = string
  default     = ".*LabEksNodeRole.*"
}

variable "enable_ebs_csi" {
  description = <<-EOT
    Installe le pilote EBS CSI. Sans IRSA ni Pod Identity, il utilise le rôle des nœuds, qui
    doit alors avoir les droits ec2:CreateVolume, AttachVolume, etc. : ce n'est pas le cas de
    LabEksNodeRole (voir docs/deploiement-aws.md). Désactivé par défaut.
  EOT
  type        = bool
  default     = false
}

variable "admin_cidrs" {
  description = <<-EOT
    Adresses autorisées à joindre l'API publique du cluster : celle du poste de l'opérateur
    (infra/aws/lib.sh la relève et la passe en TF_VAR_admin_cidrs). Jamais 0.0.0.0/0.
  EOT
  type        = list(string)

  validation {
    condition     = length(var.admin_cidrs) > 0 && !contains(var.admin_cidrs, "0.0.0.0/0")
    error_message = "admin_cidrs doit lister des adresses précises (par exemple 203.0.113.7/32), pas 0.0.0.0/0."
  }
}
