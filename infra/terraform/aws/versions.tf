# Infrastructure AWS de Collector.shop (AWS Academy Learner Lab). Documentation :
# docs/deploiement-aws.md. État local (terraform.tfstate), ignoré par Git : le Learner Lab ne
# permet pas de créer de compte de service pour un backend partagé, et l'environnement est
# détruit à la fin de chaque session.
terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

provider "aws" {
  region = var.region

  # Étiquettes posées sur toutes les ressources créées par Terraform.
  default_tags {
    tags = local.tags
  }
}
