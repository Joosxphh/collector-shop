output "cluster_name" {
  description = "Nom du cluster EKS."
  value       = aws_eks_cluster.this.name
}

output "region" {
  description = "Région du cluster."
  value       = var.region
}

output "kubeconfig_command" {
  description = "Commande d'ajout du cluster au kubeconfig."
  value       = "aws eks update-kubeconfig --region ${var.region} --name ${aws_eks_cluster.this.name} --alias collector-eks"
}

output "vpc_id" {
  description = "VPC du cluster (vérification de la destruction)."
  value       = aws_vpc.this.id
}

output "node_group_name" {
  description = "Node group managé (attente des nœuds et diagnostic dans up.sh)."
  value       = aws_eks_node_group.default.node_group_name
}
