const reasons = {
  no_link: "Aucun lien d’archive fourni par la référence.",
  unsupported_protocol: "Le lien n’est pas une archive HTTPS directe prise en charge.",
  origin_not_allowed: "L’hébergeur HTTPS n’est pas autorisé dans la configuration du serveur.",
  unsupported_file: "Aucun nom de fichier d’archive compatible.",
  invalid_hash: "L’empreinte SHA-256 fournie est invalide.",
  missing_hash: "Empreinte SHA-256 manquante : synchronise à nouveau la source.",
  approval_required: "Archive sans SHA-256 : approbation explicite requise par l’administrateur, uniquement pour une archive autorisée.",
  unsupported_unsigned_format: "Format non pris en charge sans SHA-256.",
  invalid_size: "Taille de l’archive invalide ou supérieure à la limite du serveur.",
  invalid_filename: "Nom du fichier d’archive invalide.",
  torrent_import_required:"Lien BitTorrent détecté. L’administrateur doit importer et vérifier l’archive dans Transferts sur le serveur avant le téléchargement client.",no_authorized_archive: "Aucune archive autorisée pour cette référence. Le serveur ne précise pas le motif.",
  resync_required: "Diagnostic absent pour cette référence. Vérifie les liens dans le Linker.",
  local_integrity_mismatch: "Le fichier local ne correspond plus à ses métadonnées de vérification.",
  linked_no_active_reference: "La fiche IGDB existe, mais aucune référence active n’est associée.",
  identity_conflict: "Les identifiants du jeu et de la référence ne correspondent pas. Vérifie l’association dans le Linker.",
  ambiguous: "Plusieurs jeux correspondent : vérifie les associations dans le Linker.",
  not_available: "La référence ne possède pas de fichier disponible ni d’archive importable.",
};

export function describeResolution(result) {
  const diagnostics = Array.isArray(result?.diagnostics) && result.diagnostics.length
    ? result.diagnostics
    : (Array.isArray(result?.details) ? result.details : []).map(code => ({ code }));
  if (diagnostics.length) {
    return diagnostics.map(({ code, count }) =>
      (Number.isSafeInteger(count) && count > 1 ? count + " références : " : "") +
      (Object.hasOwn(reasons, code) ? reasons[code] : "Référence indisponible : consulte le diagnostic du Linker.")
    ).join("\n");
  }
  if (Object.hasOwn(reasons, result?.reason)) return reasons[result.reason];
  if (result?.reason === "unsupported") return "Aucune archive autorisée disponible. Consulte le diagnostic du Linker sur le serveur ; actualise le serveur pour obtenir le motif exact.";
  return "Aucune référence active du serveur ne correspond à ce jeu.";
}

