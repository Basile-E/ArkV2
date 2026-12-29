const en = {
  common: { services: "Services" },
  arkServices: {
    title: "Services",
    subtitle:
      "Configure the optional services for your ArkV2 installation. Your local library is always available without an account.",
    local: "Local mode",
    localDescription:
      "Library, local save backups, download queue and Retro are available without signing in. Features still depend on the appropriate local tools and your own configured sources.",
    server: "Your server",
    serverDescription:
      "Connect to your own ArkV2 instance to browse the server catalog, request downloads and back up library organization. No account is needed for browsing or downloading. Accounts are optional for organization backups.",
    available: "Available · self-hosted",
    planned: "Not connected yet",
    plannedHint:
      "Not implemented in this build. You will configure this service here once it is ready.",
    open: "Open Services",
    view: "Service details",
    configure: "Configure server",
    organization: {
      title: "Library organization",
      description: "Manually back up favorites, folders and preferences to your server.",
    },
    cloudSaves: {
      title: "Cloud saves",
      description: "Back up and restore PC and Retro save files on your own storage.",
    },
    achievements: {
      title: "Achievements",
      description: "Synchronize achievements and playtime across your devices.",
    },
    librarySync: {
      title: "Library sync",
      description: "Keep game metadata and library state in sync between devices.",
    },
    remoteDownloads: {
      title: "Remote downloads & companion",
      description: "Manage downloads and pair devices with your own server.",
    },
    social: {
      title: "Friends & community",
      description: "Profiles, friends, messaging and community features.",
    },
    reviews: {
      title: "Reviews",
      description: "Community reviews, ratings and likes on your own instance.",
    },
    mods: {
      title: "Mods",
      description: "Configure compatible mod integrations using your own sources.",
    },
    trainers: {
      title: "Trainers",
      description: "Configure optional trainer integrations using your own sources.",
    },
  },
};
const fr = {
  common: { services: "Services" },
  arkServices: {
    title: "Services",
    subtitle:
      "Configure les services facultatifs de ton installation ArkV2. La bibliothèque locale reste accessible sans compte.",
    local: "Mode local",
    localDescription:
      "Bibliothèque, sauvegardes locales, file de téléchargement et rétro sont accessibles sans connexion. Ces fonctions dépendent des outils locaux nécessaires et des sources que tu configures.",
    server: "Ton serveur",
    serverDescription:
      "Connecte-toi à ton instance ArkV2 pour parcourir le catalogue, demander des téléchargements et sauvegarder l’organisation de ta bibliothèque. Aucun compte requis pour consulter ou télécharger ; compte facultatif pour les sauvegardes.",
    available: "Disponible · auto-hébergé",
    planned: "Pas encore connecté",
    plannedHint:
      "Non implémenté dans cette version. Tu pourras configurer ce service ici lorsqu’il sera prêt.",
    open: "Ouvrir les services",
    view: "Détails du service",
    configure: "Configurer le serveur",
    organization: {
      title: "Organisation de la bibliothèque",
      description:
        "Sauvegarde manuelle des favoris, dossiers et préférences sur ton serveur.",
    },
    cloudSaves: {
      title: "Sauvegardes cloud",
      description:
        "Sauvegarder et restaurer les fichiers de sauvegarde PC et rétro sur ton propre stockage.",
    },
    achievements: {
      title: "Succès",
      description: "Synchroniser les succès et le temps de jeu entre tes appareils.",
    },
    librarySync: {
      title: "Synchronisation de bibliothèque",
      description:
        "Synchroniser les métadonnées et l’état de la bibliothèque entre appareils.",
    },
    remoteDownloads: {
      title: "Téléchargements à distance et compagnon",
      description: "Gérer les téléchargements et associer des appareils à ton serveur.",
    },
    social: {
      title: "Amis et communauté",
      description: "Profils, amis, messagerie et communauté.",
    },
    reviews: {
      title: "Avis",
      description: "Avis, notes et mentions J’aime sur ta propre instance.",
    },
    mods: {
      title: "Mods",
      description: "Configurer des intégrations de mods avec tes propres sources.",
    },
    trainers: {
      title: "Trainers",
      description:
        "Configurer les intégrations facultatives de trainers avec tes propres sources.",
    },
  },
};
export default { en, fr };

// Replace inherited visible copy without altering the translations needed by
// the historical, unmounted account UI.
Object.assign(en, {
  bigPicture: { ascendPremiumFeatures: "ArkV2 Services" },
  settings: {
    smoothTransitionsDescription: "Animate page changes and the startup splash.",
  },
  profile: {
    signInToAscend: "Open Services",
    signInPrompt: "Configure optional account services in ArkV2.",
    avatar: { uploadHint: "Your picture is stored on this device." },
  },
  library: {
    libraryBackups: {
      description:
        "Back up and restore local save data across your library with Ludusavi.",
      viewerAscendHint: "Local backups are available without an account.",
    },
    backups: {
      transferIntro:
        "Local backups are available here. Cloud save transfer will be configured in Services.",
      cloudBackupsRequirePremium: "Cloud saves are not connected yet.",
      signInToUseCloudBackups: "Configure cloud saves in Services when available.",
    },
    playTimeEdit: {
      description: "Set the playtime shown for this game. It stays on this device.",
      edited: "Edited on this device.",
    },
    rateGame: {
      anonymousDescription: "Hide your username and picture.",
      anonymousGuestDescription: "Reviews without an account are anonymous.",
    },
  },
  storeAccounts: {
    wishlist: {
      description:
        "Get notified when a game on your wishlist is added to your configured catalogue. Watching {{count}} games.",
    },
  },
  retro: {
    expanded: {
      description:
        "Explore more systems, standalone emulators and setup resources using your own local files.",
    },
    layout: {
      cloudSavesHint: "Cloud saves will be configured in Services.",
      ascendIncluded: "Local mode",
    },
  },
});
Object.assign(fr, {
  bigPicture: { ascendPremiumFeatures: "Services ArkV2" },
  settings: {
    smoothTransitionsDescription:
      "Anime les changements de page et l’écran de démarrage.",
  },
  profile: {
    signInToAscend: "Ouvrir les services",
    signInPrompt: "Configure les services de compte facultatifs dans ArkV2.",
    avatar: { uploadHint: "Ton image est stockée sur cet appareil." },
  },
  library: {
    libraryBackups: {
      description:
        "Sauvegarde et restaure les données locales de ta bibliothèque avec Ludusavi.",
      viewerAscendHint: "Les sauvegardes locales sont accessibles sans compte.",
    },
    backups: {
      transferIntro:
        "Les sauvegardes locales sont disponibles ici. Le transfert cloud sera configuré dans Services.",
      cloudBackupsRequirePremium: "Les sauvegardes cloud ne sont pas encore connectées.",
      signInToUseCloudBackups:
        "Configure les sauvegardes cloud dans Services lorsqu’elles seront disponibles.",
    },
    playTimeEdit: {
      description: "Modifie le temps de jeu affiché. Il reste sur cet appareil.",
      edited: "Modifié sur cet appareil.",
    },
    rateGame: {
      anonymousDescription: "Masque ton nom et ton image.",
      anonymousGuestDescription: "Les avis sans compte sont anonymes.",
    },
  },
  storeAccounts: {
    wishlist: {
      description:
        "Sois averti lorsqu’un jeu de ta liste apparaît dans ton catalogue. {{count}} jeux suivis.",
    },
  },
  retro: {
    expanded: {
      description:
        "Explore davantage de consoles, émulateurs et ressources de configuration avec tes propres fichiers locaux.",
    },
    layout: {
      cloudSavesHint: "Les sauvegardes cloud seront configurées dans Services.",
      ascendIncluded: "Mode local",
    },
  },
});

Object.assign(en.arkServices, {
  serverCatalog: { title: "Server catalog & downloads", description: "Browse games on your server and request preparation and transfer without the legacy downloader." },
});
Object.assign(fr.arkServices, {
  serverCatalog: { title: "Catalogue et téléchargements serveur", description: "Parcours les jeux de ton serveur, demande leur préparation puis télécharge-les sans l’ancien downloader." },
});
en.download = { protondb: { noAppId: "No exact Steam match found. Enter the Steam App ID to look up this game.", loading: "Loading community and Steam Deck ratings…", unavailable: "Compatibility data unavailable. Open ProtonDB to check directly.", lookup: "Look up" } };
fr.download = { protondb: { deck: "Deck", noAppId: "Aucune correspondance Steam exacte. Renseigne le Steam App ID pour consulter les notes.", loading: "Chargement des notes de la communauté et du Steam Deck…", unavailable: "Données de compatibilité indisponibles. Consulte ProtonDB directement.", lookup: "Rechercher" } };
en.arkCatalog = {
  guest: "Guest access", title: "Server catalog", subtitle: "Games already stored on your ArkV2 server.", open: "Open server catalog",
  admin: "Server administration", refresh: "Refresh", connectTitle: "Connect to your ArkV2 server",
  connectDescription: "Configure the server address in Services. No account is needed.",
  connect: "Configure server", count: "{{count}} games", readyCount: "available", search: "Search server games…",
  loading: "Loading catalog…", empty: "No matching games. Add games to your server folders.",
  fileSize: "Size", status: "Status", download: "Download from server", downloadHint: "Choose a destination. For a game folder, choose the same destination to resume.",
  transfers: "Server transfers", transferHint: "Transfers continue while you browse ArkV2. Server requests persist if you close the app.",
  noTransfers: "No download requests yet.", pause: "Pause", resume:"Resume", retry:"Retry", eta:"Remaining", cancel: "Cancel", reveal: "Show in folder", serverRequest: "Server request",
  state: { available: "Available", onDemand: "On demand", missing: "Missing", queued: "Queued", preparing: "Preparing on server", ready: "Ready on server", downloading: "Downloading", paused:"Paused", pausing:"Pausing", resuming:"Resuming", complete: "Complete", failed: "Failed", cancelled: "Cancelled" }
};
fr.arkCatalog = {
  guest: "Accès sans compte", title: "Catalogue serveur", subtitle: "Jeux déjà présents sur ton serveur ArkV2.", open: "Ouvrir le catalogue serveur",
  admin: "Administration serveur", refresh: "Actualiser", connectTitle: "Connecte-toi à ton serveur ArkV2",
  connectDescription: "Configure l’adresse du serveur dans Services. Aucun compte requis.",
  connect: "Configurer le serveur", count: "{{count}} jeux", readyCount: "disponibles", search: "Rechercher un jeu serveur…",
  loading: "Chargement du catalogue…", empty: "Aucun jeu correspondant. Ajoute des jeux dans les dossiers du serveur.",
  fileSize: "Taille", status: "État", download: "Télécharger depuis le serveur", downloadHint: "Choisis une destination. Pour reprendre un dossier de jeu interrompu, sélectionne la même destination.",
  transfers: "Transferts serveur", transferHint: "Les transferts continuent pendant la navigation. Les demandes serveur sont conservées si tu fermes l’app.",
  noTransfers: "Aucune demande de téléchargement.", pause: "Pause", resume:"Reprendre", retry:"Réessayer", eta:"Temps restant", cancel: "Annuler", reveal: "Afficher dans le dossier", serverRequest: "Demande serveur",
  state: { available: "Disponible", onDemand: "Sur demande", missing: "Absent", queued: "En attente", preparing: "Préparation serveur", ready: "Prêt sur le serveur", downloading: "Téléchargement", paused:"En pause", pausing:"Mise en pause", resuming:"Reprise", complete: "Terminé", failed: "Échec", cancelled: "Annulé" }
};


en.arkConnection = {
  optionalAccount: "Optional account — organization backup",
  title: "Server connection", connected: "Connected", offline: "Offline", checking: "Checking…", reconnecting: "Reconnecting…",
  instructions: "On the server PC, enable local network access in ArkV2 Server and copy its address. Both devices must be on the same trusted network.",
  test: "Test & connect", testing: "Testing…", httpHint: "An IP address alone uses port 8787. HTTP is accepted for private IPv4 addresses; accounts and transfers are unencrypted. Use only on a trusted network.",
  current: "Current", refresh: "Refresh", localAdmin: "Manage games in ArkV2 Server on the server PC.", openAdmin: "Open server administration",
  restart: "Server found. ArkV2 is restarting to connect to {{url}}.", success: "Connected to {{url}}.",
  offlineHint: "If the server is offline, check the address and allow ArkV2 Server through the Windows firewall for private networks. On macOS, allow local network access in System Settings if prompted. Your local library still works.",
};
fr.arkConnection = {
  optionalAccount: "Compte facultatif — sauvegarde des préférences",
  title: "Connexion au serveur", connected: "Connecté", offline: "Hors ligne", checking: "Vérification…", reconnecting: "Reconnexion…",
  instructions: "Sur le PC serveur, active le réseau local dans ArkV2 Server et copie son adresse. Les deux appareils doivent être sur le même réseau de confiance.",
  test: "Tester et connecter", testing: "Test en cours…", httpHint: "Une IP seule utilise le port 8787. HTTP est accepté pour les IPv4 privées : comptes et transferts ne sont pas chiffrés. Utilise uniquement un réseau de confiance.",
  current: "Adresse actuelle", refresh: "Actualiser", localAdmin: "Gère les jeux dans ArkV2 Server sur le PC serveur.", openAdmin: "Ouvrir l’administration du serveur",
  restart: "Serveur trouvé. ArkV2 redémarre pour se connecter à {{url}}.", success: "Connecté à {{url}}.",
  offlineHint: "Si le serveur est hors ligne, vérifie son adresse et autorise ArkV2 Server dans le pare-feu Windows pour les réseaux privés. Sur macOS, autorise l’accès au réseau local dans Réglages Système si demandé. Ta bibliothèque locale reste accessible.",
};
