/** Badge du vendeur (US-05) : texte fourni par l'API, « Vendeur particulier ». */
export function SellerBadge({ label }: { label: string }) {
  return <span className="badge badge-seller">{label}</span>;
}
