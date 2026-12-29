import type { BotState } from '@ledge/ui/bots/poseFor';
import type { SectionId } from '../nav/state';
import type { Bucket, GroupBy } from '../list/model';
import type { DaemonInfo, OmpApproval, PackReason, ProjectColor, ToolStatus, TransmissionOp, UpdateFailure, TodoStatus } from '@ledge/protocol';
import type { PlanDoc, ToolKind, Verb } from '../session/exchanges';
import type { Change } from '../session/changedFiles';
import type { FinishedNotify, SoundCategory, SoundVolume } from '@ledge/ui/sounds/preferences';
import type { SshProblem, Summary, Why } from '@ledge/fleet';
import type { SaveRefusal } from '../projects/useProjectSave';
import type { ScanStep } from '../projects/useLedgeScan';
import type { DraftProblem } from '../settings/machineDrafts';
import type { SaveOutcome } from '../settings/useMachineEditor';
import type { DeviceWord } from '../settings/recovery';
import type { ModelId, VoiceLang } from '../voice/types';

type PlanStatus = PlanDoc['status'];

/** French counts 0 and 1 as singular. */
const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);
/** « de Otto », « d’Iris ». */
const deName = (n: string) => (/^[aeiouyhàâéèêîôûAEIOUYHÀÂÉÈÊÎÔÛ]/.test(n) ? `d’${n}` : `de ${n}`);
const andList = (xs: readonly string[]) => new Intl.ListFormat('fr', { type: 'conjunction' }).format(xs);
/** A device in a sentence: a name the user gave is said bare, a model takes its article (« l'iPad », « cet iPad », « de l'iPad »). */
const vowel = (w: string) => /^[aeiouyhàâéèêîôûAEIOUYHÀÂÉÈÊÎÔÛ]/.test(w);
const theDevice = (d: DeviceWord) => (d.named ? d.text : vowel(d.text) ? `l'${d.text}` : `le ${d.text}`);
const thisDevice = (d: DeviceWord) => (d.named ? d.text : vowel(d.text) ? `cet ${d.text}` : `ce ${d.text}`);
const ofDevice = (d: DeviceWord) => (d.named ? deName(d.text) : vowel(d.text) ? `de l'${d.text}` : `du ${d.text}`);
const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Desktop's copy in French: the source of truth, whose shape is `Messages` (see messages.ts, which loads it on demand). */
export const fr = {
  /** What OpenRig's rigs ask the person, in the Rigs view's « Demandes » (docs/mockups/ledge-human-operator-ab-lot1.html, #40 D1). */
  asks: {
    pill: { decision: 'décision' },
    recommendedBy: (seat: string) => `Recommandé par ${seat}`,
    details: 'Détails', answerOther: 'Répondre autrement…',
    progress: (n: number, total: number) => `${n}/${total} répondues · la réponse part à la dernière`,
    notSent: (why: string) => `Pas envoyée : ${why}`,
    // Validated by the user, 20:52Z.
    uncertain: 'Envoi incertain : la réponse est peut-être partie. Réessayer ne l’enverra pas deux fois.',
    settlesAll: 'Cette réponse règle toute la demande, y compris les questions sans réponse.',
    already: 'Déjà réglée ailleurs'
  },
  side: {
    // docs/mockups/ledge-sidebar-names.html, card 2 (v2): a session's nickname as a field in place of the old « Renommer… » box.
    rename: {
      placeholder: (n: string) => `Surnom de ${n}`, keep: 'renommer', escKey: 'Échap', cancel: 'annuler',
      outdated: (machine: string) => `Mettez Ledge à jour sur ${machine} pour donner un surnom à cette session.`
    },
    /** Issue #16 (docs/mockups/ledge-reorder.html): putting projects and sessions in order. `i` is already an ordinal (« 1re », « 2e »). */
    reorder: {
      grip: 'Glisser pour déplacer · Alt+↑ / Alt+↓',
      moved: (n: string, i: string, total: number, p: string) => `${n} est maintenant ${i} sur ${total} dans ${p}.`,
      movedProject: (n: string, i: string, total: number) => `${n} est maintenant ${i} sur ${total} projets.`,
      fileInto: (n: string, p: string) => `Lâcher pour ranger ${n} dans ${p}`,
      offline: (n: string) => `Impossible de déplacer ${n} : le daemon Ledge local n'est pas joignable.`,
      outdated: (n: string) => `Impossible de déplacer ${n} : mettez à jour le daemon Ledge local, il ne sait pas encore garder l'ordre.`,
      stale: (n: string) => `${n} n'a pas été déplacé : la liste a changé entre-temps. Réessayez.`
    },
    rigs: 'Rigs', kernel: 'Kernel', coordination: 'Coordination', rigOf: (name: string) => `Le rig ${name} sur la page OpenRig`, rigAsks: (n: number) => `${n} ${n > 1 ? 'demandes' : 'demande'}`, 
    label: 'Barre latérale', newSession: 'Nouvelle session', searchLabel: 'Rechercher une session',
    views: 'Vues', atelier: 'Atelier', projects: 'Projets', newProject: 'Nouveau projet', unassigned: 'Sans projet',
    machines: 'Machines', agents: (n: number) => plural(n, `${n} agent`, `${n} agents`), offline: 'hors ligne', seatStopped: 'arrêté', daemonUpdating: 'mise à jour du daemon', settings: 'Réglages', shortcuts: 'Raccourcis clavier',
    empty: {
      sessions: 'Aucune session pour l’instant.', sessionsBody: 'Une session lance un agent dans un dossier ou un projet.', newSession: 'Créer une session',
      stopped: 'OpenRig est arrêté.', stoppedBody: 'Le démarrer lance aussi le kernel : l’opérateur, l’advisor et la file.', start: 'Démarrer OpenRig', starting: 'Démarrage d’OpenRig…',
      retry: 'Réessayer', openPage: 'Ouvrir la page OpenRig',
      noActive: 'Aucun agent actif.', noActiveBody: 'Aucun projet n’a d’agent en marche. H affiche tous les projets.', showAll: 'Afficher tous les projets',
      installedOn: (machine: string) => `Il est installé sur ${machine} : démarre-le depuis sa page.`, offlineOf: (n: number, m: number) => `hors ligne · ${n}/${m}`,
      noRig: 'Aucun rig pour l’instant.', noRigBody: 'Un rig est une équipe d’agents.', noRigOperator: (name: string) => `${name}, l’opérateur du kernel, peut t’aider à en composer un.`
    },
    active: (n: number) => plural(n, `${n} actif`, `${n} actifs`),
    // #40 PR 3 (design-ux, 11/27 18:05Z): the tag of a session waiting for the person, in the Atelier skin's tree (the phone's D6 words).
    waitTag: { approval: 'Accord', question: 'Question', error: 'Erreur' } as Record<'approval' | 'question' | 'error', string>,
    allow: 'Oui', deny: 'Non', reply: 'Répondre', see: 'Voir',
    ofHelper: (parent: string) => `↳ ${parent}`,
    hideDone: 'Seulement les projets avec un agent actif (H)', moreProjects: (n: number) => `+${n} ${plural(n, 'projet', 'projets')} sans agent actif`,
    dense: 'Mode compact (D)', byBranch: 'Grouper par branche (B)', branchTag: (b: string) => `Branche ${b}`,
    machineTag: { tip: (m: string) => `Tourne sur ${m}`, off: (m: string) => `${m} est déconnectée`, project: (m: string) => `Projet du Ledge de ${m}` }, foldAll: 'Tout replier',
    /** Projects of other machines (#160 follow-up, option A, docs/mockups/ledge-remote-projects.html). */
    remote: {
      hidden: (n: number) => `${n} ${plural(n, 'masqué', 'masqués')} sur ce PC`, show: 'Afficher',
      offline: { title: (m: string) => `${m} déconnectée`, body: 'Ses projets reviendront à la reconnexion.' },
      // `bodyLocal`: this PC's daemon is the one that cannot carry them over SSH (docs/mockups/ledge-remote-projects-ssh-texts.md §1).
      outdated: { title: (m: string) => `Les projets de ${m} ne s’affichent pas`, body: (m: string) => `Le Ledge de ${m} est trop ancien. Mettez-le à jour.`, bodyLocal: 'Le Ledge de ce PC est trop ancien pour les afficher. Mettez-le à jour.' },
      sameRepo: (p: string) => `Même dépôt que ${p} (PC).`, merge: (p: string) => `Réunir dans ${p}`, keepBoth: 'Garder les deux',
      merged: (v: string, m: string, p: string) => `${v} (${m}) est réuni dans ${p}. Le projet reste sur ${m}, masqué ici.`
    },
    tree: 'Projets, branches et sessions',
    fold: (name: string) => `Replier ${name}`, unfold: (name: string) => `Déplier ${name}`,
    foldKids: (name: string) => `Masquer les sous-agents de ${name}`,
    unfoldKids: (name: string) => `Afficher les sous-agents de ${name}`,
    newHere: (name: string) => `Nouvelle session dans ${name}`,
    newOn: (branch: string) => `Nouvelle session sur ${branch}`,
    filterProject: (name: string) => `N’afficher que ${name} dans l’atelier`,
    moreDone: (n: number) => `+${n} ${plural(n, 'terminée', 'terminées')}`,
    archiveOne: (name: string) => `Archiver ${name}`,
    manageOne: (name: string) => `Gérer la session ${name}`,
    terminalOne: (name: string) => `Ouvrir le terminal de ${name}`,
    kids: (n: number) => `${n} ${plural(n, 'sous-agent', 'sous-agents')}`,
    wt: 'Worktree lié',
    tallyNeed: 'à décider', tallyWork: 'au travail', tallyOff: 'hors ligne', tallyDone: 'terminées',
    // Issue #1 (docs/mockups/ledge-background-work.html) : le travail en arrière-plan d'une session disponible.
    background: 'en arrière-plan', tallyBackground: 'en arrière-plan',
    kidsWorking: (n: number, w: number) => `${n} ${plural(n, 'sous-agent', 'sous-agents')}, dont ${w} au travail`,
    bgTip: {
      kids: (n: number) => `Disponible, mais ${n} ${plural(n, 'sous-agent travaille', 'sous-agents travaillent')} encore.`,
      command: (label: string) => `Disponible, mais une commande lancée en arrière-plan tourne encore : « ${label} ». Ledge ne sait pas quand elle finira.`
    },
    // Les menus du clic droit dans la barre latérale : un projet, « Sans projet », l'en-tête Archives, une archive.
    ctx: {
      label: (name: string) => `Actions pour ${name}`,
      newHere: 'Nouvelle session ici', broadcast: 'Écrire à tout le projet…', addFolder: 'Ajouter un dossier…', edit: 'Modifier le projet…',
      fold: 'Replier', unfold: 'Déplier', deleteProject: 'Supprimer le projet…', newSession: 'Nouvelle session…', newProject: 'Nouveau projet…',
      editOn: (m: string) => `Modifier (sur ${m})`, takeOver: 'Reprendre sur ce PC', hide: 'Masquer sur ce PC',
      deleteAll: (n: number) => `Tout supprimer (${n})…`,
      skipped: (k: number) => `${k} ${plural(k, 'gardée', 'gardées')} : leur machine doit mettre Ledge à jour`,
      restoreAll: 'Tout restaurer', restoredAll: (n: number) => `${n} ${plural(n, 'session remise à sa table', 'sessions remises à leur table')}.`,
      read: 'Lire'
    },
    archives: 'Archives', archiveFilter: 'Filtrer les archives', archiveFilterPh: 'Filtrer les archives…',
    archiveEmpty: 'Rien d’archivé pour l’instant.', archiveNone: 'Aucune archive ne correspond.',
    read: (name: string, project: string, task: string, when: string) => `Relire ${name}, ${project}, ${task}, archivée ${when}`,
    restoreOne: (name: string) => `Remettre ${name} à la table`,
    resumeOne: (name: string) => `Reprendre ${name}`,
    deleteOne: (name: string) => `Supprimer ${name}`,
    dropHelp: (name: string) => `Déposez sur un projet pour y ranger ${name}.`,
    state: {
      approval: 'attend ton accord', question: 'te pose une question', error: 'en erreur',
      working: 'au travail', starting: 'démarre', idle: 'au repos', done: 'terminée', offline: 'hors ligne'
    } satisfies Record<string, string>
  },
  titlebar: {
    label: 'Barre de fenêtre',
    waiting: (n: number) => plural(n, `${n} session attend : ouvrir la première`, `${n} sessions attendent : ouvrir la première`),
    dnd: 'Ne pas déranger', dndOn: 'Ne pas déranger : activé', minimize: 'Réduire', maximize: 'Agrandir', restore: 'Restaurer', close: 'Fermer'
  },
  openrig: {
    notFollowedYet: 'Ledge le suit dans quelques secondes.',
    talkToOperator: 'Parler à l’opérateur', writeToLedge: 'Écrire à Ledge', operatorNotYet: 'Ledge ne suit pas encore la session de l’opérateur : elle apparaît dans quelques secondes.',
    seatOf: (rig: string, role?: string) => (role ? `Siège ${role} du rig ${rig}` : `Siège du rig ${rig}`), version: (v: string) => `OpenRig ${v}`,
    rigStatus: (s: string) => ({ running: 'En marche', stopped: 'Arrêté', partial: 'Partiel', starting: 'Démarrage…' } as Record<string, string>)[s] ?? s,
    daemon: 'Daemon', kernel: 'Kernel', rigs: 'Rigs', snapshot: (s: string) => `snapshot ${s}`,
    failed: (why: string) => `Échec : ${why}`,
    busy: 'Une autre action OpenRig est en cours sur cette machine.',
    notInstalledTitle: 'OpenRig n’est pas installé',
    notInstalled: 'La commande rig est introuvable sur cette machine. Ledge n’installe rien lui-même.',
    howToInstall: 'Comment l’installer',
    offline: 'Cette machine est hors ligne.',
    outdated: 'Le Ledge de cette machine est trop ancien pour piloter OpenRig. Mettez-le à jour.',
    loading: 'Lecture d’OpenRig…',
    launch: {
      role: 'Rôle', runtime: 'Harnais', model: 'Modèle', modelPlaceholder: 'par défaut',
      fewer: (role: string) => `Un siège de moins pour ${role}`, more: (role: string) => `Un siège de plus pour ${role}`, permsRole: 'Comme le rig', permsColumn: 'Permissions',
      policy: { auto: 'Auto', standard: 'Standard', open: 'Ouvert', yolo: 'YOLO', locked: 'Verrouillé' } as Record<string, string>,
      nonInterruptive: 'Accepter les avertissements de premier lancement',
      delegation: '5 · Qui délègue à qui', pairs: 'Par paires (build-2 → review-2)', all: 'Chaque siège → tous ceux qu’il délègue',
      save: (name: string) => `Enregistrer dans mes specs sous « ${name} »`,
      check: 'Vérifier', go: (n: number) => `Lancer ${n} ${n > 1 ? 'sièges' : 'siège'}`,
      checking: 'Vérification…', launching: 'Lancement…',
      planOk: (n: number) => `Le plan passe : ${n} ${n > 1 ? 'sièges' : 'siège'}.`, planBlocked: (status: string) => `Le plan ne passe pas (${status}).`,
      noPolicy: (n: number) => `${n} ${n > 1 ? 'sièges sans' : 'siège sans'} politique de permissions : la posture par défaut s’applique.`,
      launched: (name: string) => `Rig « ${name} » lancé.`,
      errors: { reserved_name: 'Ce nom est réservé.', daemon_stopped: 'Démarrez le daemon OpenRig d’abord.', cwd_missing: 'Ce dossier n’existe pas sur cette machine.', spec_not_found: 'Cette spec n’est plus dans la bibliothèque.', busy: 'Une autre action OpenRig est en cours sur cette machine.', not_installed: 'OpenRig n’est pas installé sur cette machine.', offline: 'Cette machine est hors ligne.', outdated: 'Le Ledge de cette machine est trop ancien.', rig_exists_running: 'Une équipe de ce nom tourne déjà : choisis un autre nom.', rig_exists_stopped: 'Une équipe arrêtée porte déjà ce nom : reprends-la, ou choisis un autre nom.', spec_changed: 'Le fichier a changé depuis sa lecture. Revérifie-le avant de lancer.', launch_slow: 'OpenRig n’a pas fini à temps et continue peut-être : attends que l’équipe apparaisse, lance-la sous un autre nom, ou redémarre OpenRig si rien ne vient.', openrig_too_old: 'Cet OpenRig est trop ancien pour cette action : mets-le à jour.', uncertain: 'La réponse n’est pas arrivée : regarde si l’équipe est là avant de recommencer.' } as Record<string, string>,
      loadingSpecs: 'Lecture des specs…',
    },
    reseat: {
      fewer: (role: string) => `Un siège de moins pour ${role}`, more: (role: string) => `Un siège de plus pour ${role}`,
      working: (id: string) => `${id} travaille : son travail en cours s’arrête.`,
      errors: { rig_not_running: 'Ce rig ne tourne pas.', rig_root_unknown: 'Les agents de ce rig sont introuvables : impossible de copier un siège.', no_fallback: 'Aucun siège en marche ne peut reprendre les tâches ouvertes : rien n’a changé.', openrig_too_old: 'Cet OpenRig ne sait pas faire passer les tâches d’un siège à un autre : mets-le à jour pour retirer un siège.' } as Record<string, string>
    },
    /** The Roles view (docs/mockups/ledge-openrig-roles.html), read-only. */
    roles: {
      edit: 'Modifier', save: 'Enregistrer', saving: 'Enregistrement…', cancel: 'Annuler',
      draftOver: 'Le fichier a changé depuis tes modifications : enregistrer le remplace.',
      editErrors: { no_coordinator: 'Le coordinateur n’est pas installé sur cette machine.', too_large: 'Ce rôle est trop long : 512 Kio au plus.', offline: 'Cette machine est hors ligne.', outdated: 'Le Ledge de cette machine est trop ancien pour modifier ce rôle.', uncertain: 'La connexion a coupé pendant l’enregistrement : relis le rôle avant de recommencer.' } as Record<string, string>,
      searchPh: 'Rôle, skill, fichier…', searchLabel: 'Chercher un rôle',
      filters: { all: 'Tous', used: 'Utilisés', mine: 'Mes specs', builtin: 'OpenRig' } satisfies Record<'all' | 'used' | 'mine' | 'builtin', string>,
      filterLabel: 'Filtrer les rôles', listLabel: 'Rôles de la machine',
      groupMine: 'Mes specs', groupBuiltin: 'Livrés avec OpenRig',
      seats: (n: number) => plural(n, `${n} siège`, `${n} sièges`), importOnly: 'importée seulement',
      library: 'Bibliothèque', repo: 'dépôt', identical: 'identique', differs: 'différent', builtinSrc: (v?: string) => (v ? `Livré avec @openrig/cli ${v}` : 'Livré avec OpenRig'),
      copyPath: 'Copier le chemin', copied: 'Copié', copy: 'Copier',
      lens: 'Vu', lensSpec: 'selon la spec', lensFrom: 'depuis',
      lensSpecHint: 'Résolu par Ledge à partir du YAML : ce que la spec demande, pas ce qu’un siège a reçu.',
      lensSeatHint: (session: string, v?: string) => `Ce qu’OpenRig a résolu au lancement de ${session}${v ? ` (OpenRig ${v})` : ''}.`,
      lensSeatNoLive: (session: string) => `OpenRig n’a pas pu être interrogé sur ${session} : ce qui suit vient de la spec du rig.`,
      profile: 'Profil', rigSpec: 'Spec du rig', composed: 'composée par Ledge au lancement',
      tabs: { role: 'Rôle', params: 'Paramètres', context: 'Contexte de démarrage', yaml: 'YAML source' } satisfies Record<'role' | 'params' | 'context' | 'yaml', string>,
      tabsLabel: 'Vues du rôle',
      // Provenance
      pv: { here: 'ici', inh: 'hérité', abs: 'non déclaré', unk: 'inconnu' } satisfies Record<'here' | 'inh' | 'abs' | 'unk', string>,
      legend: { here: 'écrit dans ce fichier — une liste vide écrite s’affiche « vide »', inh: 'vient d’ailleurs, la source est nommée', abs: 'écrit nulle part', unk: 'pas connaissable ici, la raison est donnée' } satisfies Record<'here' | 'inh' | 'abs' | 'unk', string>,
      why: { resolved_at_launch: 'résolu au lancement', not_exposed: 'non exposé par OpenRig', unreadable: 'illisible', ambiguous: 'ambigu', not_found: 'introuvable', missing_from_guidance: 'prévu, absent de CLAUDE.md' } as Record<string, string>,
      from: { import: 'import', defaults: 'defaults', profile: 'profil', rig: 'rig', pod: 'pod', member: 'membre', launch: 'lancement', openrig: 'OpenRig', plugin: 'plugin', seat: 'siège' } as Record<string, string>,
      // Role tab
      /** [in bold, the rest] */
      roleSum: (n: number, seat: string | null): readonly [string, string] => (seat
        ? [`Ce que ${seat} lit comme consignes`, n > 1 ? ` : le role.md du rôle, puis ${n - 1 > 1 ? 'les fichiers' : 'le fichier'} que le rig ajoute à ce siège, tapés dans son terminal au démarrage.` : ' : le role.md du rôle, tapé dans son terminal au démarrage.']
        : ['Les consignes du rôle', n > 1 ? ` : ${n} fichiers, tapés dans le terminal de chaque siège au démarrage, dans cet ordre.` : ' : son role.md, tapé dans le terminal de chaque siège au démarrage.']),
      roleCtxLink: (n: number) => `Tout le contexte de démarrage (${n} ${n > 1 ? 'pièces' : 'pièce'}) →`,
      noRole: 'Ce rôle ne déclare pas de consignes. Ce que ses sièges reçoivent quand même est dans Contexte de démarrage.',
      fileMissing: 'Fichier introuvable', fileUnreadable: 'Fichier illisible', fileTruncated: (kb: string) => `Fichier tronqué à ${kb} : la suite n’est pas affichée.`,
      reading: 'Lecture du fichier…', rendered: 'Rendu', raw: 'Brut', renderLabel: 'Affichage du fichier',
      // Delivery tags
      delivery: { send_text: 'tapé dans le terminal', guidance_merge: (into: string) => `bloc géré dans ${into}`, skill_install: 'skill installée', action: 'action OpenRig', auto: 'auto' },
      freshOnly: 'premier démarrage seulement', alsoRestore: 'aussi à la reprise', restoreOnly: 'à la reprise seulement', required: 'requis', optional: 'facultatif',
      // Parameters tab
      sIdent: 'Identité', sExec: 'Exécution', sImports: 'Imports', sUses: (p: string) => `Ce que le profil « ${p} » utilise`, sRes: 'Ressources déclarées',
      sFiles: 'Fichiers et actions de démarrage', sFilesSpec: 'part du rôle seulement', sFilesSeat: 'voir Contexte de démarrage pour l’ensemble',
      sSeats: 'Sièges qui utilisent ce rôle', sSeatsSub: 'rigs connus du daemon',
      fName: 'Nom', fVersion: 'Version', fDesc: 'Description', fRuntime: 'Runtime', fModel: 'Modèle', fEffort: 'Effort', fProfile: 'Profil', fCwd: 'Dossier de travail', fCulture: 'Culture',
      fSkills: 'Skills', fGuidance: 'Guidance', fSubagents: 'Sous-agents', fPlugins: 'Plugins', fRr: 'Ressources runtime', fActions: 'Actions',
      empty: 'vide', resolved: 'résolu', modelSpec: 'Le rôle ne fixe pas de modèle.', modelToday: 'Ses sièges aujourd’hui', effortDefault: 'défaut du runtime',
      pluginCarries: (skills: number, hooks: number) => `${skills} skills · ${hooks} hooks`, show: 'Afficher', hide: 'Masquer',
      loadout: 'Projetées pour ce siège (rig skill loadout)',
      rrTarget: 'fusionné dans', rrNa: (rt: string) => `Non installé sur ce siège (runtime ${rt}).`, rrMerged: 'Réglages effectifs après fusion', rrMergedWhy: 'ni OpenRig ni Claude ne publient le résultat de la fusion',
      showFragment: 'Voir le fragment', seatAdds: 'Ajouts du rig',
      thSeat: 'Siège', thRig: 'Rig', thRt: 'Runtime · modèle', thExtra: 'En plus du rôle', thState: 'État', viewFrom: 'Voir depuis',
      noSeat: 'Aucun siège d’un rig connu n’utilise ce rôle.', stWork: 'Au travail', stIdle: 'Disponible', stStopped: 'Arrêté',
      importOnlyNote: ['Spec importée, pas un rôle.', ' Elle n’a pas de profil et n’occupe aucun siège ; d’autres rôles l’importent pour partager plugins et fragments runtime.'] as readonly [string, string],
      importedBy: 'Importée par', unresolved: 'fichier importé introuvable',
      // Startup context tab
      ctxIntro: (seat: string, codex: boolean): readonly [string, string] => ['Il n’y a pas de prompt système unique.', ` Voici ce que ${seat} reçoit au démarrage, dans l’ordre que rend OpenRig. Les blocs de ${codex ? 'AGENTS.md' : 'CLAUDE.md'} sont partagés par tous les sièges du même dossier ; les pièces tapées dans le terminal sont propres au siège.`],
      ctxSpec: ['Selon la spec,', ' seule la part du rôle est connue : la culture, le périmètre et les blocs OpenRig viennent du rig qui le lance. Choisissez un siège dans « Vu depuis » pour l’ensemble.'] as readonly [string, string],
      ctxNoSeat: '« Vu » ne propose que « selon la spec » : aucun siège n’utilise ce rôle.',
      one: 'Pièce par pièce', all: 'Tout à la suite', modeLabel: 'Lecture des pièces', piecesLabel: 'Pièces du contexte de démarrage', readable: 'lisibles',
      p: { harness: 'Prompt de base du harnais', role: 'Rôle', cultureDefault: 'Culture OpenRig par défaut', culture: 'Culture du rig', scope: 'Périmètre du siège', start: 'Démarrage OpenRig', onb1: 'Accueil OpenRig 1/2', onb2: 'Accueil OpenRig 2/2', skills: 'Skills du siège', identity: 'Identité du siège' },
      harnessSrc: 'fourni par le harnais',
      layer: 'couche', inferred: 'déduite du chemin',
      layers: { agent: 'rôle', profile: 'profil', culture: 'culture du rig', rig: 'rig', pod: 'pod', member: 'membre', openrig: 'OpenRig', seat: 'siège', unknown: 'inconnue' } as Record<string, string>,
      opaqueT: 'Non lisible depuis Ledge', opaqueD: 'Ce texte est intégré au harnais. Ni OpenRig ni Ledge ne le voient ; il passe avant tout le reste.',
      missingT: 'Prévue, mais pas trouvée', missingD: (file: string, into: string) => `OpenRig a inscrit ${file} au plan de démarrage de ce siège, mais le bloc n’est pas dans ${into}. Le plan n’est pas une preuve de livraison.`,
      notShown: 'Pas montré ici',
      unavailable: { harness_own_files: 'ce que le harnais charge de lui-même : ~/.claude/CLAUDE.md, le reste de CLAUDE.md, la mémoire, les hooks de démarrage ;', effective_settings: 'les réglages effectifs après fusion (seuls les fragments sont connus) ;', delivered_content: 'les messages reçus après le démarrage (queue, rig send).', harness_prompt: 'le prompt de base du harnais.' } as Record<string, string>,
      // YAML tab
      yImport: 'Importé', ySeat: (seat: string, path: string) => `Membre ${seat} dans ${path}`,
      // States
      loading: 'Lecture des rôles…', loadingRole: 'Lecture du rôle…',
      daemonStoppedT: (m: string) => `Le daemon OpenRig est arrêté sur ${m}`, daemonStopped: 'La liste des rôles et les sièges viennent du daemon. Démarrez-le sur la page Topologie.', goTopology: 'Aller à Topologie',
      outdated: 'Le Ledge de cette machine est trop ancien pour lire les rôles. Mettez-le à jour.',
      failed: (e: string) => `Les rôles n’ont pas pu être lus : ${e}`,
      missingFile: 'Fichier introuvable', missingFileP: 'La bibliothèque liste encore ce rôle, mais le fichier n’existe plus. Ses paramètres sont inconnus.',
      invalid: 'Spec invalide', invalidP: 'Le fichier existe mais ne se lit pas. Les paramètres ne s’affichent pas ; le YAML brut reste lisible, ligne fautive marquée.',
      invalidAt: (msg: string, line?: number, col?: number) => (line ? `agent.yaml ne se lit pas : ligne ${line}${col ? `, colonne ${col}` : ''} — ${msg}` : `agent.yaml ne se lit pas : ${msg}`),
      divergeT: 'La bibliothèque diffère du dépôt', showCopy: 'Afficher', libUsed: 'Bibliothèque (utilisée)', repoCopy: 'Dépôt', seeDiff: 'Voir les différences', hideDiff: 'Masquer les différences',
      noResultsT: (q: string) => `Aucun rôle ne contient « ${q} »`, noResults: 'La recherche porte sur le nom, le résumé, les skills et les fichiers de démarrage.', clear: 'Effacer la recherche',
      noneT: 'Aucun rôle', none: 'OpenRig ne liste aucun rôle sur cette machine.',
    },
    confirm: {
      title: (what: string, machine: string) => `Arrêter ${what} sur ${machine} ?`,
      restartTitle: (what: string, machine: string) => `Redémarrer ${what} sur ${machine} ?`,
      daemon: 'le daemon OpenRig', kernel: 'le kernel', coordinator: 'la coordination', rig: (name: string) => `le rig « ${name} »`,
      working: (n: number) => (n === 0 ? 'Aucun siège ne travaille en ce moment.' : n > 1 ? `${n} sièges travaillent ; leur travail en cours s’arrête avec eux.` : '1 siège travaille ; son travail en cours s’arrête avec lui.'),
      /** The daemon's stop leaves the seats in tmux: said with what it interrupts. */
      continues: (n: number) => `${n === 0 ? '' : n > 1 ? `Les ${n} sièges continuent dans tmux. ` : 'Le siège continue dans tmux. '}S’interrompent :`,
      restartNote: 'Un snapshot est pris d’abord ; chaque siège reprend ensuite sa conversation quand son harnais le permet.',
    }
  },
  crumb: { atelier: 'Atelier', list: 'Liste', settings: 'Réglages', clearFilter: 'Retirer le filtre : voir tous les projets', escape: 'Échap', openParent: (n: string) => `Ouvrir la conversation de ${n}` },
  top: {
    grouping: 'Regrouper les sièges OpenRig', groupingBy: { projects: 'Projets', rigs: 'Rigs' }, groupingHint: { projects: 'Les sessions de tes projets, sans les sièges OpenRig', rigs: 'Les sièges OpenRig : chaque rig, le kernel à part' }, 
    helpersHide: 'Masquer les sous-agents', helpersShow: 'Afficher les sous-agents', pause: 'Figer les animations', play: 'Animer',
    shortcuts: 'Raccourcis clavier (?)',
    panelHide: 'Masquer le panneau', panelHideTitle: 'Masquer le panneau (O)', terminalGone: 'Siège arrêté : plus de terminal'
  },
  usage: {
    harness: { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor Agent', agy: 'Antigravity CLI' } as Record<string, string>,
    five: '5 h', week: 'Semaine', weekShort: 'Sem.', month: 'Mois',
    session5: 'Session · 5 h', weekAll: 'Semaine · tous modèles', weekOf: (m: string) => `Semaine · ${m}`, perModel: 'Par modèle',
    poolShort: { cursor: 'Cursor', other: 'Autres', third_party_5h: 'Tiers 5 h', third_party_week: 'Tiers sem.' } as Record<string, string>,
    pool: { cursor: 'Modèles Cursor', other: 'Autres modèles', third_party_5h: 'Claude et GPT · 5 h', third_party_week: 'Claude et GPT · semaine' } as Record<string, string>,
    poolHint: { cursor: 'Composer, Grok, Auto', other: 'Claude, GPT, Gemini… au prix de l’API' } as Record<string, string>,
    perPool: 'Par réserve', monthTotal: 'Total inclus · mois', weekCursor: 'Semaine · modèles Cursor', weekGemini: 'Semaine · Gemini',
    agyGeminiGroup: 'Modèles Gemini', agyGeminiHint: 'Neon, Carbon, Helium, Hydrogen, Orchestrator',
    agyThirdGroup: 'Modèles Claude et GPT', agyThirdHint: 'Claude Opus 5.5, Sonnet 5.5',
    untouched: 'non entamée',
    // `date`: the moment is a date a week or more away (« 1 déc. »), not an hour or a weekday.
    resetAt: (t: string, date = false) => `remise ${date ? 'le' : 'à'} ${t}`, resetIn: (t: string, d: string, date = false) => `remise ${date ? 'le' : 'à'} ${t} · dans ${d}`,
    resumes: (t: string, date = false) => `reprend ${date ? 'le' : 'à'} ${t}`, resumesOn: (t: string, date = false) => `atteinte · reprend ${date ? 'le' : 'à'} ${t}`,
    ago: (a: string) => `il y a ${a}`, unreachable: 'injoignable',
    unread: 'limite non lue', unreadMsg: 'Cursor ne donne pas à Ledge le détail de cette offre. Son usage reste lisible sur cursor.com.', dashboard: 'cursor.com/dashboard ↗',
    agyNoQuota: 'sans quota fixe', agyNoQuotaMsg: 'Ce compte Antigravity fonctionne à la demande (Pay-As-You-Go) et n’a pas de fenêtre 5 h ou hebdomadaire.',
    title: (h: string) => `Limites · ${h}`,
    signedIn: (m: string) => `Compte connecté sur ${m}`, read: (a: string) => `lu il y a ${a}`, lastRead: (a: string) => `dernière lecture il y a ${a}`,
    neverRead: 'pas encore lu', unreachHost: (h: string) => `${h} injoignable`, unreachAgy: 'agy usage injoignable',
    alertFive: 'fenêtre 5 h', alertWeek: 'semaine', alertAgyFive: 'Gemini · 5 h', alertAgyWeek: 'Gemini · semaine', alertMonth: 'total du mois', alertWeekTotal: 'total de la semaine', alertModel: (m: string) => `semaine ${m}`,
    alertThreshold: (p: number, at: string | null) => (at ? `${p} % · remise ${at}` : `${p} %`), alertFull: (at: string | null, date = false) => (at ? `Atteinte · reprend ${date ? 'le ' : ''}${at}` : 'Atteinte'),
    notifyTitle: (h: string) => `${h} : limite atteinte`, notifyBody: (w: string, at: string | null, date = false) => (at ? `${w} · reprend ${date ? 'le ' : ''}${at}` : w),
    ack: 'Compris',
    and: ' et ', alertAt: (p: number) => `Alerte à ${p} %`, settings: 'Réglages', open: (h: string) => `Limites de ${h} : détail`
  },
  foot: { sessions: 'Sessions locales et SSH', islandOn: 'Île active', islandOff: 'Île masquée', islandTitle: 'Réglages de l’île' },
  /** Ledge Desktop finds no daemon token in WSL: `{name}` holes are filled with code (the distro, the user, a command). */
  /** Windows without WSL, where Ledge Desktop runs Ledge on this PC (docs/mockups/ledge-windows-native.md, approved 2026-12-22). */
  native: {
    noWsl: {
      title: 'Ce PC n’a pas WSL',
      body: 'Cette version de Ledge Desktop a besoin de WSL. Sans WSL, installe la version sans WSL : elle apporte Ledge, Node et Git.',
      download: 'Télécharger la version sans WSL'
    },
    build: 'sans WSL',
    start: {
      title: 'Ledge démarre sur ce PC',
      body: 'Au premier lancement, Ledge Desktop prépare Ledge, Node et Git dans ton dossier utilisateur. Cela peut prendre une minute.'
    },
    down: {
      title: 'Ledge s’est arrêté sur ce PC',
      body: (s: number) => `Ledge Desktop le relance dans ${s} s. Tes sessions continuent : elles ne dépendent pas de lui.`,
      now: 'Relancer maintenant',
      log: 'Le détail est dans le journal :'
    },
    restarted: 'Ledge a redémarré sur ce PC. Tes sessions ont continué.',
    agents: {
      title: 'Agents',
      hint: 'Claude Code et Codex sur ce PC, installés dans ton compte, sans droits administrateur.',
      found: (v: string) => `Installé · ${v}`,
      notInstalled: 'Non installé',
      install: 'Installer',
      installing: 'Installation…',
      installed: (n: string) => `${n} est installé. Au premier lancement, connecte-toi dans le terminal de la session.`,
      failed: (n: string, code: number) => `L’installation de ${n} a échoué (code ${code}).`,
      manual: 'Pour l’installer toi-même, lance dans PowerShell :',
      retry: 'Réessayer',
      npmTag: 'Version npm',
      npm: (n: string) => `Ledge ne peut pas lancer le ${n} installé avec npm. « Installer » ajoute la version officielle, sans toucher à celle de npm.`
    },
    launch: {
      missing: (n: string) => `${n} n’est pas installé sur ce PC.`,
      goInstall: 'L’installer',
      npm: (n: string) => `Ledge ne peut pas lancer le ${n} installé avec npm.`
    },
    machine: 'Ce PC',
    /** What says WSL elsewhere, as Windows without WSL says it (the mockup's swaps; applied by i18n/messages.ts). */
    wording: {
      noteLead: 'Ledge rejoint vos serveurs par SSH, depuis ce PC. ',
      localKind: 'Local · Windows',
      aliasHint: 'Nom d’un bloc Host de %USERPROFILE%\\.ssh\\config.',
      aliasWorks: 'L’alias fonctionne depuis ce PC, sans mot de passe.',
      alias: 'Alias introuvable. Ajoutez un bloc Host pour cet alias dans %USERPROFILE%\\.ssh\\config.',
      key: 'La clé SSH est refusée. Vérifiez IdentityFile pour cet alias dans %USERPROFILE%\\.ssh\\config.',
      hostKey: 'La clé du serveur n’est pas encore approuvée. Connectez-vous une fois depuis ce PC avec ssh et cet alias.',
      terminal: 'windows'
    }
  },
  daemonNotFound: {
    root: {
      title: 'Ledge Desktop ouvre WSL en root',
      body: 'Il cherche le démon dans la distribution {distro}, sous l’utilisateur {user}, et n’y trouve pas son jeton. Une distribution importée avec {import} s’ouvre en root. Dans WSL, ajoutez à {conf} :',
      yourUser: '<votre utilisateur>', distro: '<distribution>',
      then: 'Puis dans PowerShell, quand aucune session ne tourne : cette commande arrête tout ce qui tourne dans {distro}. Ledge se reconnecte tout seul.'
    },
    other: {
      title: 'Ledge Desktop ne trouve pas le démon dans WSL',
      body: 'Il le cherche dans la distribution par défaut, {distro}, sous l’utilisateur {user}, et n’y trouve pas son jeton. Lancez {setup} dans la distribution où Ledge est installé : sa dernière ligne dit ce qui ne va pas. Ledge se reconnecte tout seul.',
      bodyUnknown: 'Il le cherche dans la distribution WSL par défaut et n’y trouve pas son jeton. Lancez {setup} dans la distribution où Ledge est installé : sa dernière ligne dit ce qui ne va pas. Ledge se reconnecte tout seul.',
      older: 'Démon plus ancien que ce Ledge Desktop ? Mettez-le à jour. Installé avec npm', git: 'Installé depuis un clone git'
    }
  },
  sections: { general: 'Général', workspace: 'Espace de travail', appearance: 'Apparence', island: 'Île', notifications: 'Notifications', sounds: 'Sons', dictation: 'Dictée', machines: 'Machines', openrig: 'OpenRig', mobile: 'Accès mobile', projects: 'Projets', notes: 'Notes', shortcuts: 'Raccourcis clavier', about: 'À propos' } as Record<SectionId, string>,
  settings: {
    nav: 'Sections des réglages', back: 'Retour à l’atelier',
    saved: (what: string) => `Réglage enregistré · ${what}`,
    hints: {
      general: 'Langue, démarrage, agent par défaut, contexte max et mises à jour.',
      workspace: 'L’interface IDE : où s’ouvre une session, la barre d’état, les terminaux.',
      appearance: 'Thème, couleur de Ledge, échelle et mouvements.',
      island: 'L’île en haut de l’écran : où elle se pose et ce qu’elle signale.',
      notifications: 'Qui vous prévient, et quand vous laisser tranquille.',
      sounds: 'Les signaux sonores de votre équipe.',
      dictation: 'Dicter vos messages aux agents. La voix est transcrite sur ce PC, rien ne part ailleurs.',
      machines: 'Cette machine et vos serveurs SSH. Une seule liste pour l’île et Ledge Desktop.',
      // No sentence under this title: the mockup draws none.
      openrig: '',
      mobile: 'Piloter vos agents depuis votre téléphone, via le serveur relais. Le contenu est chiffré de bout en bout : le serveur ne peut ni le lire ni le modifier.',
      projects: 'Projets, dépôts et dossiers mémorisés.',
      notes: 'Ce que Ledge sait de votre environnement : vos notes, pour les sessions.',
      shortcuts: 'Dans l’application, et partout dans Windows.',
      about: 'Versions et mises à jour.'
    } as Record<SectionId, string>,
    machineOffline: 'Une machine est hors ligne', updateWaiting: 'Une mise à jour est disponible',
    mobileOffline: "L'accès mobile est hors ligne", mobileAsks: "Un appareil demande l'accès", // The tab's dot after a passkey recovery: one label per cause, a count when there are several (P18).
    mobileRecovery: {
      recovered: 'Une reconnexion par passkey à vérifier', refused: 'Une tentative de reconnexion refusée', blocked: 'Reconnexion par passkey bloquée',
      several: (n: number) => `Accès mobile : ${n} points à vérifier`
    },
    workspace: {
      openSession: 'Ouvrir une session',
      active: 'Dans le groupe actif', right: 'À droite', saved: (where: string) => `Ouvrir une session : ${where}`,
      statusBar: 'Barre d’état', usage: 'Limites d’usage des comptes',
      usageSaved: (on: boolean): string => (on ? 'Limites d’usage affichées dans la barre d’état' : 'Limites d’usage masquées de la barre d’état'),
      tabs: 'Onglets', tabColour: 'Couleur du projet sur les onglets',
      tabColourHint: 'Une ligne à la couleur du projet en haut de l’onglet d’une session. Un onglet sans projet n’en a pas.',
      tabColourSaved: (on: boolean): string => (on ? 'Couleur du projet affichée sur les onglets' : 'Couleur du projet retirée des onglets'),
      alertBefore: 'Alerte à', alertAfter: '% d’une fenêtre (ambre au-delà)',
      alertLess: 'Baisser le seuil d’alerte de 5 %', alertMore: 'Monter le seuil d’alerte de 5 %',
      terminals: 'Terminaux', webglBefore: 'Rendu rapide (WebGL) pour', webglAfter: 'terminaux visibles au plus',
      webglLess: 'Un terminal de moins en WebGL', webglMore: 'Un terminal de plus en WebGL', webglSaved: (n: number) => `Rendu rapide (WebGL) : ${n} terminaux visibles au plus`,
      wheel: 'Défilement à la molette', wheelHint: 'Dans l’historique d’un terminal comme dans un programme qui garde la souris (Claude Code en plein écran).',
      wheelSystem: 'Comme Windows', wheelFixed: 'Un nombre de lignes par cran', wheelStep: 'Lignes par cran', wheelAfter: 'lignes par cran',
      wheelLess: 'Une ligne de moins par cran', wheelMore: 'Une ligne de plus par cran',
      wheelLines: (n: number) => `${n} ligne${n > 1 ? 's' : ''} par cran`, wheelSaved: (what: string) => `Défilement à la molette : ${what}`, wheelSavedSystem: 'comme Windows',
      /** « Ouvrir dans… » (lot 11, docs/mockups/ledge-ide-open-in.html): the editor, what this PC lacks, Zed's limit. */
      openIn: 'Ouvrir dans…', notInstalled: 'non installé', zedNoWsl: 'pas les dossiers WSL',
      openInSaved: (editor: string) => `Ouvrir dans… : ${editor}`,
      boot: 'Au démarrage', bootLast: 'La dernière disposition', bootFixed: 'La disposition', bootAtelier: 'L’atelier seul',
      bootNone: 'Enregistrez d’abord une disposition.', bootDeleted: (name: string) => `« ${name} » a été supprimée : Ledge rouvre la dernière disposition.`,
      bootList: 'Disposition ouverte au démarrage',
      bootSaved: (choice: string) => `Au démarrage : ${choice}`,
      dispositions: 'Dispositions', apply: 'Appliquer', del: 'Supprimer'
    },
    general: {
      lang: 'Langue', langHint: 'S’applique tout de suite, menu de la zone de notification compris.',
      langs: { fr: 'Français', en: 'English' } as Record<'fr' | 'en', string>,
      // The language that stays speaks: the other one is the language asked for, which did not load.
      langFailed: 'Le français reste affiché : l’anglais n’a pas pu être chargé.',
      autostart: 'Lancer au démarrage de Windows', autostartHint: 'Ledge Desktop s’ouvre avec votre session Windows.',
      autostartMissing: 'Pas proposé ici : seule l’application installée peut se lancer avec Windows.',
      autostartFailed: 'Windows n’a pas pris ce réglage.', autostartOff: 'Pas de lancement au démarrage',
      tool: 'Agent par défaut', toolHint: 'Proposé au lancement d’une nouvelle session.', toolSaved: (name: string) => `Agent par défaut : ${name}`,
      // « Vue par défaut d'une session » (docs/mockups/ledge-session-view-default.html, #300, validated 2026-11-13).
      view: 'Vue par défaut d’une session', viewHint: 'La vue qu’ouvre une session neuve. Un siège OMP en marche s’ouvre toujours sur le Terminal ; une machine sans terminal, sur le Fil.',
      viewSaved: (v: string) => `Vue par défaut : ${v}`,
      // « Échanges passés » (#41, docs/mockups/ledge-thread-cowork-complement.md §1), validé par jde le 2026-11-27.
      past: 'Échanges passés', pastHint: 'Dans le fil d’une session, un échange terminé garde sa demande et sa réponse en vue ; le travail entre les deux se replie sous « Travail ». Le dernier échange reste ouvert.',
      pastChoices: { folded: 'Repliés', open: 'Ouverts' }, pastSaved: { folded: 'Échanges passés : repliés', open: 'Échanges passés : ouverts' },
      context: 'Contexte max', contextHint: 'Au-delà, une session est proche de sa limite : l’arbre le montre (◔), « Passer le relais » est dans son menu, et Ledge relève de lui-même une session qui travaille sans demander.',
      usageAlert: 'Alerte de limite d’usage', usageAlertHint: 'Au-delà, Ledge Desktop vous prévient une seule fois qu’une fenêtre d’usage d’un harnais (5 h, semaine, par modèle) approche de sa limite. Les limites sont celles du compte, lues sur chaque machine.',
      usageAlertSaved: (pct: number) => `Alerte de limite d’usage : ${pct} %`, usageAlertUnknown: 'Aucune machine ne donne encore les limites de ses harnais : mettez à jour Ledge, ou connectez Claude Code.',
      // « Comptes lus » (docs/mockups/ledge-usage-sign-in.html, #301, validated 2026-11-13).
      accounts: 'Comptes lus', accountsHint: 'Les comptes dont Ledge lit les limites, par machine.', signInNeeded: 'reconnexion nécessaire',
      signInAgain: (harness: string, machine: string) => `Reconnectez-vous dans ${harness} sur ${machine}.`,
      signInAgainAgy: (machine: string) => `Lancez agy login sur ${machine}.`,
      contextSaved: (pct: number) => `Contexte max : ${pct} %`, contextUnknown: 'Mettez à jour le daemon Ledge local pour régler ce seuil.'
    },
    updates: {
      title: 'Mises à jour',
      version: (v: string | null) => (v ? `Ledge ${v}` : 'Ledge Desktop'),
      phase: {
        idle: 'Aucune vérification pour l’instant.',
        checking: 'Recherche d’une nouvelle version…',
        current: 'Ledge Desktop est à jour.',
        available: (v: string) => `Ledge ${v} est disponible. Rien n’est installé sans votre clic.`,
        installing: (v: string) => `Installation de Ledge ${v}. Ledge Desktop redémarrera seul.`,
        failedCheck: 'La vérification a échoué. Vérifiez votre connexion.',
        failedInstall: 'L’installation a échoué. L’application n’a pas changé.'
      },
      upToDate: 'À jour',
      installingTag: (percent: number | null) => (percent === null ? 'Installation…' : `Installation… ${percent} %`),
      install: 'Installer', retry: 'Réessayer',
      auto: 'Rechercher les mises à jour', autoHint: 'Au démarrage, puis toutes les 6 heures. Ledge ne met jamais à jour sans votre clic.',
      autoOn: 'Recherche automatique des mises à jour', autoOff: 'Recherche manuelle des mises à jour',
      checking: 'Vérification…', never: 'Jamais vérifié', checkedNow: 'Vérifié à l’instant', checkedAgo: (d: string) => `Vérifié il y a ${d}`,
      source: 'Sur les releases GitHub de kl-ledge/ledge.', check: 'Vérifier'
    },
    appearance: {
      profile: 'Profil', avatar: 'Photo de profil', avatarHint: 'À côté de « Vous » dans le fil d’une session. Choisissez une image ou déposez-la sur le rond. Elle reste sur ce PC.',
      avatarFile: 'Fichier de la photo de profil', avatarChoose: 'Choisir une image…', avatarRemove: 'Retirer la photo',
      avatarSaved: 'Photo de profil', avatarRemoved: 'Photo de profil retirée',
      avatarRefused: { notImage: 'Ce fichier n’est pas une image.', tooLarge: 'Image trop lourde : 8 Mo au plus.', unreadable: 'Cette image n’a pas pu être lue.' },
      pack: 'Pack', packHint: 'Des couleurs, des mascottes et des décors, sans code. Les couleurs des états restent celles de Ledge.',
      packNone: 'Ledge', packNoneNote: 'L’apparence d’origine', packBoth: 'Sombre et clair', packDarkOnly: 'En clair : mascottes et icônes seulement', packLightOnly: 'En sombre : mascottes et icônes seulement',
      packKept: 'L’apparence affichée est sa dernière version lisible.', packIgnored: (fields: string) => `Champs inconnus dans pack.json, ignorés : ${fields}`,
      packColor: 'Couleur du pack', packColorSaved: 'Couleur de Ledge : celle du pack', accentFromPack: (name: string) => `Donnée par le pack ${name}. Choisissez-en une autre pour la remplacer.`,
      packFolder: 'Ouvrir le dossier des packs', packRefresh: 'Actualiser', packSaved: (name: string) => `Pack ${name}`, packRefused: 'ne peut pas être utilisé :',
      packReasons: {
        bad_folder: () => 'son dossier doit avoir un nom en minuscules, chiffres et tirets.',
        no_manifest: () => 'il n’y a pas de pack.json dans son dossier.',
        bad_manifest: where => (where === 'pack.json' ? 'son pack.json est mal écrit.' : `le champ ${where} de son pack.json n’est pas valable.`),
        hard_to_read: where => `le texte serait illisible sur la couleur ${where}.`,
        newer: () => 'il demande une version plus récente de Ledge.',
        missing_image: where => `l’image ${where} manque.`,
        not_image: where => `${where} n’est pas une image PNG, WebP ou JPEG.`,
        image_too_large: where => `l’image ${where} est trop lourde, 2 Mo au plus.`,
        image_too_wide: where => `l’image ${where} est trop grande, 4096 pixels de côté au plus.`,
        pack_too_large: () => 'ses images sont trop lourdes, 12 Mo au plus en tout.',
        unreadable: () => 'son dossier n’a pas pu être lu.',
        extra_file: where => `il contient ${where}, qui n’est ni une image ni pack.json.`,
        not_zip: where => `${where} n’est pas un fichier .zip lisible.`,
        download_failed: () => 'le téléchargement a été interrompu.'
      } as Record<PackReason, (where: string) => string>,
      packEmpty: 'Aucun pack installé. Déposez le dossier d’un pack dans ~/.ledge/packs, puis actualisez.',
      // Installing, exporting and removing a pack as a .zip (docs/mockups/ledge-packs-share.md, step 1).
      packFile: {
        installZip: 'Installer un .zip…', zipFile: 'Fichier .zip d’un pack', more: (name: string) => `Actions du pack ${name}`,
        exportZip: 'Exporter en .zip', remove: 'Retirer…',
        exported: (file: string) => `${file} enregistré dans Téléchargements`,
        installed: (name: string) => `Pack ${name} installé`, removed: (name: string) => `Pack ${name} retiré`,
        oldDaemon: (version: string) => `Le Ledge de cette machine (${version}) ne sait pas encore installer, exporter ni partager un pack. Mettez-le à jour pour vous en servir.`,
        dropHint: 'Vous pouvez aussi déposer un fichier .zip sur cette rangée.',
        zipTitle: 'Installer ce pack ?', zipFrom: (file: string) => `Depuis ${file}`,
        zipFacts: (images: number, size: string) => `${images} images · ${size}`,
        size: (bytes: number) => `${(bytes / 1e6).toFixed(1).replace('.', ',')} Mo`,
        both: 'Sombre et clair', darkOnly: 'Sombre seulement', lightOnly: 'Clair seulement',
        zipSafe: 'Un pack ne contient que des images et un pack.json, jamais de code. Ledge l’a vérifié avant de vous le proposer.',
        install: 'Installer', cancel: 'Annuler', close: 'Fermer',
        wearNow: 'Le porter tout de suite',
        zipRefusedTitle: 'Ce pack ne peut pas être installé',
        zipRefused: (file: string) => `${file} a été vérifié et refusé :`,
        zipFix: 'Demandez à la personne qui vous l’a envoyé de le corriger, ou corrigez-le en suivant le guide des packs.',
        guide: 'Le guide des packs',
        sameTitle: (name: string) => `« ${name} » est déjà installé`,
        sameText: 'Le pack reçu porte le même nom de dossier. Ses images et ses couleurs ont changé.',
        replace: 'Remplacer', keepBoth: 'Garder les deux',
        keepBothNote: (id: string) => `Le pack reçu sera installé sous le nom ${id}.`,
        sameIdentical: 'Ce pack est déjà installé, à l’identique. Rien à faire.',
        removeTitle: (name: string) => `Retirer « ${name} » ?`,
        removeOwn: 'Son dossier est supprimé de ~/.ledge/packs. Ce pack n’existe que sur cette machine : exportez-le d’abord si vous voulez le garder.',
        removeZip: 'Son dossier est supprimé de ~/.ledge/packs. Vous l’avez reçu en fichier : gardez ce .zip si vous voulez le réinstaller.',
        removeWorn: 'Ledge reprend son apparence d’origine.',
        exportFirst: 'Exporter d’abord', removeGo: 'Retirer',
        // When the daemon fails (design-ux, 2026-12-26): a toast for an unopened .zip and the menu's export, a red line in a dialog that stays open.
        noAnswer: 'Ledge n’a pas répondu. Réessayez.',
        openFailed: (file: string) => `Ledge n’a pas répondu : ${file} n’a pas été ouvert. Réessayez.`,
        exportFailed: (name: string, why: string) => `Le pack ${name} n’a pas pu être exporté : ${why}`,
        exportNoAnswer: (name: string) => `Ledge n’a pas répondu : le pack ${name} n’a pas été exporté. Réessayez.`,
        removeFailed: (why: string) => `Le pack n’a pas pu être retiré : ${why}`
      },
      // The gallery, updates and reports (docs/mockups/ledge-packs-share.md, step 2 and its answers to dev-front).
      packGallery: {
        discover: 'Découvrir des packs', title: 'Découvrir des packs',
        intro: 'Des packs faits par des personnes qui utilisent Ledge. Chacun est vérifié par un robot, puis relu et accepté à la main avant d’entrer dans la galerie.',
        by: (author: string) => `par ${author}`, added: (date: string) => `ajouté le ${date}`,
        install: 'Installer', installing: 'Installation…', isInstalled: 'Installé', update: 'Mettre à jour', updating: 'Mise à jour…',
        needsNewer: 'Demande une version plus récente de Ledge',
        loading: 'Lecture de la galerie…',
        empty: 'La galerie est encore vide.', emptyMore: 'Le premier pack partagé y apparaîtra dès qu’il sera accepté.',
        offline: 'La galerie n’a pas pu être lue.',
        offlineMore: 'Ledge la lit sur github.com depuis cette machine. Vérifiez sa connexion ; derrière un proxy, il doit laisser passer github.com et raw.githubusercontent.com.',
        retry: 'Réessayer',
        refusedHere: 'n’a pas pu être installé :', updateRefused: 'n’a pas pu être mis à jour :',
        yours: 'Votre pack ici ? Partagez-le depuis le menu ⋯ de sa carte, dans Réglages › Apparence.', rules: 'Les règles de la galerie',
        back: 'Tous les packs', report: 'Signaler ce pack', reportHint: 'Ouvre une demande sur GitHub',
        reportTitle: (name: string) => `Signalement : ${name}`,
        reportBody: (name: string, id: string, version: number) => `Pack : ${name} (dossier ${id}, version ${version})\n\nCe qui ne va pas :`,
        dark: 'Sombre', light: 'Clair', licenceShort: 'Licence', licenceNote: 'Libre de réutiliser en citant son auteur',
        newVersion: 'Nouvelle version',
        installed: (name: string) => `Pack ${name} installé`, updated: (name: string) => `Pack ${name} mis à jour`,
        updateFailed: (name: string, why: string) => `Le pack ${name} n’a pas pu être mis à jour : ${why}`,
        updateNoAnswer: (name: string) => `Ledge n’a pas répondu : le pack ${name} n’a pas été mis à jour. Réessayez.`,
        removeGallery: 'Son dossier est supprimé de ~/.ledge/packs. Il vient de la galerie : vous pourrez le réinstaller.'
      },
      packShare: {
        share: 'Partager dans la galerie…',
        title: (name: string) => `Partager « ${name} » dans la galerie`,
        checked: 'Vérifié par Ledge', checking: 'Vérification…', checkRead: 'Le pack se lit sans erreur',
        checkImages: (n: number, size: string) => `${n} images, ${size} en tout`,
        checkThemes: { both: 'Des couleurs pour le thème sombre et le clair', dark: 'Des couleurs pour le thème sombre seulement', light: 'Des couleurs pour le thème clair seulement', none: 'Pas de couleurs : mascottes et images seulement' } as Record<'both' | 'dark' | 'light' | 'none', string>,
        rulesTitle: 'Ce que la galerie accepte',
        licence: 'Le pack est partagé sous la licence', licenceMore: ': chacun peut l’utiliser, le copier et le modifier, même hors de Ledge, à condition de vous citer comme auteur.',
        licenceUrl: 'https://creativecommons.org/licenses/by/4.0/deed.fr',
        rule1: 'Des images que vous avez faites, ou que vous avez le droit de partager sous cette licence.',
        rule2: 'Pas de marque, de personnage ni d’univers qui appartient à quelqu’un d’autre (films, séries, jeux…). Un tel pack reste partageable en fichier .zip, hors de la galerie.',
        rule3: 'Tout le monde pourra l’installer et le voir. La galerie n’a ni notes ni commentaires.',
        agree: 'Mon pack respecte ces règles, et je le partage sous CC BY 4.0',
        stepsTitle: 'Ce qui va se passer',
        step1: (file: string) => `Ledge crée ${file} dans Téléchargements.`,
        step2: 'GitHub s’ouvre sur une demande déjà remplie, licence comprise.',
        step3: 'Vous y déposez le fichier, puis vous envoyez la demande.',
        account: 'Il faut un compte GitHub, gratuit.',
        go: 'Créer le .zip et ouvrir GitHub',
        blockedTitle: (name: string) => `« ${name} » ne peut pas être partagé`,
        blockedOne: 'Corrigez d’abord ce problème ; le pack doit être lisible pour entrer dans la galerie :',
        blockedMany: 'Corrigez d’abord ces problèmes ; le pack doit être lisible pour entrer dans la galerie :',
        fromGallery: 'Ce pack vient déjà de la galerie : seul son auteur peut l’y partager.',
        sentTitle: 'Plus qu’une étape, sur GitHub',
        sentZip: (file: string) => `${file} est dans Téléchargements.`, showFile: 'Afficher le fichier',
        sentGithub: 'La demande est ouverte dans votre navigateur.', reopen: 'Rouvrir la demande',
        sentDrop: (file: string) => `Glissez ${file} dans la demande, puis cliquez sur « Create ».`,
        sentNext: 'Un robot vérifie le pack et prépare son aperçu. Le responsable de la galerie l’accepte, ou explique pourquoi non, dans la demande. GitHub vous prévient.',
        // The gallery's request, in the sharer's Ledge language (decision 8 of the mockup).
        requestTitle: (name: string) => `Nouveau pack : ${name}`,
        requestThemes: { both: 'sombre et clair', dark: 'sombre seulement', light: 'clair seulement', none: 'sans couleurs' } as Record<'both' | 'dark' | 'light' | 'none', string>,
        request: (p: { name: string; id: string; images: number; size: string; themes: string; version: string; date: string; file: string }) =>
          `Pack : ${p.name} (dossier ${p.id}, ${p.images} images, ${p.size}, ${p.themes})\nVérifié par Ledge ${p.version} le ${p.date}.\n\n`
          + 'Licence : en envoyant cette demande, je partage ce pack sous la licence Creative Commons\nAttribution 4.0 International (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/).\n'
          + 'J’ai fait ses images, ou j’ai le droit de les partager sous cette licence.\nIl ne reprend aucune marque, aucun personnage ni aucun univers qui appartient à quelqu’un d’autre.\n\n'
          + `Déposez ${p.file} ci-dessous, puis cliquez sur « Create ».`
      },
      theme: 'Thème', themeHint: 'Change aussi la matière des mascottes.',
      themes: { light: ['Clair', 'Galet'], dark: ['Sombre', 'Signal'] } as Record<'light' | 'dark', readonly [string, string]>,
      themeSaved: { light: 'Thème clair · Galet', dark: 'Thème sombre · Signal' } as Record<'light' | 'dark', string>,
      accent: 'Couleur de Ledge', accentHint: 'Le point, les boutons et le halo de Ledge. Les couleurs des états restent inchangées.',
      picker: 'Couleur personnalisée', hex: 'Code hexadécimal', coral: 'Corail',
      accentInvalid: 'Couleur invalide : utilisez # et six caractères hexadécimaux.',
      accentSaved: (hex: string) => `Couleur de Ledge ${hex}`, coralSaved: 'Couleur de Ledge : Corail',
      sample: 'Valider le plan', sampleHint: 'Bouton, compteur et halo de Ledge.',
      scale: 'Échelle de l’interface', scaleHint: 'Taille du texte et des contrôles de Ledge Desktop. Auto suit la mise à l’échelle de Windows.',
      percent: (n: number) => `${Math.round(n * 100)} %`, auto: 'Auto', autoAt: (pct: string) => `Auto (${pct})`, scaleSaved: (label: string) => `Échelle de l’interface ${label}`, scaleFailed: 'L’échelle n’a pas pu être appliquée.',
      reduced: 'Mouvements réduits', reducedHint: 'Les mascottes s’immobilisent ; les états restent lisibles sans animation. La préférence de Windows reste prioritaire.',
      reducedOff: 'Animations',
      seats: 'Agents autour d’une table', seatsHint: 'Au-delà, les autres agents du projet se rangent dans « +N ».',
      seatsSaved: (n: number) => `${n} agents autour d’une table`
    },
    notifications: {
      dnd: 'Ne pas déranger', dndHint: 'Suspend les bulles, les notifications Windows et les sons. Les demandes restent visibles dans l’île et dans les sessions.',
      dndSaved: (on: boolean): string => (on ? 'Ne pas déranger activé' : 'Ne pas déranger désactivé'),
      finished: 'Quand un agent a terminé', finishedHint: 'Comment Ledge Desktop vous prévient quand une tâche arrive au bout.',
      modes: { both: 'Bulle et son', bubble: 'Bulle', sound: 'Son', none: 'État de session seul' } as Record<FinishedNotify, string>,
      finishedSaved: (mode: string) => `À la fin d’un agent : ${mode}`,
      note: 'L’état de la session reste toujours visible, même sans bulle ni son.'
    },
    sounds: {
      enabled: 'Sons', enabledHint: 'Des tons courts et doux pour ce qui vous attend. Jamais en Ne pas déranger.',
      enabledSaved: (on: boolean): string => (on ? 'Sons activés' : 'Sons coupés'),
      custom: 'Personnaliser les sons',
      volume: 'Volume', volumeHint: 'Tester joue le signal de question.',
      volumes: { quiet: 'Bas', normal: 'Normal', loud: 'Fort' } as Record<SoundVolume, string>,
      volumeSaved: (label: string) => `Volume ${label.toLowerCase()}`,
      test: 'Tester', dndOn: 'Ne pas déranger est actif : aucun son.',
      when: 'Jouer un son quand',
      categories: { requests: 'Un bot a besoin de vous · accord, question', finished: 'Un bot ou Ledge a terminé sa tâche', errors: 'Quelque chose échoue', decisions: 'Vous acceptez ou refusez', team: 'Un bot arrive ou part' } as Record<SoundCategory, string>,
      categorySaved: (label: string, on: boolean): string => `${label} : ${on ? 'activé' : 'désactivé'}`,
      behind: 'Seulement quand le terminal est derrière', behindHint: 'Si Windows Terminal est au premier plan, ou si Ledge montre l’écran de l’agent, vous regardez déjà : pas de son, la bulle s’affiche quand même.',
      behindSaved: (on: boolean): string => (on ? 'Sons seulement terminal derrière' : 'Sons toujours'),
      note: 'Un seul son à la fois, pour l’île et Ledge Desktop ensemble : une rafale de demandes ne joue qu’une fois. Ouvrir, fermer et survoler restent silencieux.'
    },
    // Settings › Dictation (docs/mockups/voice-dictation, boards 1 to 4b), approved by the owner on 2026-12-21, with the owner's rulings of
    // the same day for the states the boards do not draw (failure, pause, verifying, no graphics card, unavailable).
    dictation: {
      newPill: 'nouveau',
      enabled: 'Activer la dictée',
      offHint: 'Transcrit votre voix avec Whisper, sur ce PC. L’activer télécharge le modèle.',
      downloadingHint: 'Le modèle se télécharge. La dictée sera prête à la fin.',
      readyHint: { before: 'Prête. Maintenez', after: 'dans un champ de texte, ou cliquez sur le micro.' },
      unavailable: 'La dictée n’est pas disponible sur cette version de Ledge.',
      enabledSaved: (on: boolean): string => (on ? 'Dictée activée' : 'Dictée désactivée'),
      before: 'Avant d’activer', beforeNote: 'Ce que l’activation va faire sur ce PC.',
      factDownload: { strong: (size: string) => `Un téléchargement d’environ ${size},`, rest: (name: string) => ` une seule fois : le modèle de transcription Whisper (${name}). Ledge reste utilisable pendant ce temps, et un téléchargement coupé reprend où il s’était arrêté.` },
      factSpace: { strong: (free: string, drive: string) => `Il restera ${free} libres sur ${drive}.`, before: 'Le modèle est rangé dans', after: 'et se supprime d’ici.' },
      factGpu: { strong: 'La carte graphique fera le travail :', rest: (gpu: string) => ` ${gpu} détectée (Vulkan). Une phrase est transcrite en moins d’une seconde.` },
      factCpu: { strong: 'Le processeur fera le travail.', rest: ' Aucune carte graphique Vulkan détectée. Une phrase prend quelques secondes.' },
      factMic: { strong: 'Windows peut demander l’accès au micro', rest: ' à la première dictée. S’il est refusé, Ledge le dit et ouvre le bon réglage.' },
      factPrivate: { strong: 'Rien n’est enregistré ni envoyé.', rest: ' L’audio reste en mémoire le temps de la transcription, puis il est effacé.' },
      offNote: 'Désactivée, le micro du champ de réponse reste visible mais grisé, et un clic dessus mène ici.',
      models: { turbo: 'Précis', small: 'Léger' } as Record<ModelId, string>,
      sizes: { turbo: '1,6 Go', small: '490 Mo' } as Record<ModelId, string>,
      downloadTitle: (pct: number) => `Téléchargement du modèle · ${pct} %`,
      downloadPaused: (pct: number) => `Téléchargement du modèle · en pause · ${pct} %`,
      switchTitle: (name: string, pct: number) => `Passage au modèle ${name} · ${pct} %`,
      switchPaused: (name: string, pct: number) => `Passage au modèle ${name} · en pause · ${pct} %`,
      downloadFailed: 'Téléchargement du modèle · échec',
      verifying: 'Vérification du fichier…',
      progress: (done: string, total: string) => `${done} sur ${total}`,
      speed: (rate: string) => `${rate}/s`,
      left: (time: string) => `environ ${time} restantes`,
      errors: {
        network: 'La connexion a été coupée. Le téléchargement reprendra où il s’était arrêté.',
        checksum: 'Le fichier reçu ne correspond pas au modèle attendu. Il a été supprimé.',
        disk: 'Pas assez de place sur le disque.',
        engine: 'Le nouveau modèle ne se charge pas. Le modèle actuel reste utilisé : réessayez, ou annulez.'
      } as Record<'network' | 'checksum' | 'disk' | 'engine', string>,
      refusals: {
        busy: 'Un autre téléchargement du modèle se termine. Réessayez dans un instant.',
        delete: 'Le modèle n’a pas pu être supprimé. Réessayez dans un instant.',
        other: 'La dictée n’a pas répondu. Réessayez dans un instant.'
      },
      engineFailed: 'Le modèle ne se charge pas. Supprimez-le, puis téléchargez-le de nouveau.',
      pause: 'Pause', resume: 'Reprendre', cancel: 'Annuler', retry: 'Réessayer',
      progressLabel: 'Téléchargement du modèle',
      downloadNote: 'Vous pouvez quitter cette page : le micro du champ de réponse montre aussi la progression. Ledge vérifie le fichier une fois téléchargé.',
      usage: 'Utilisation', usageLater: 'Disponible une fois le modèle prêt.',
      model: 'Modèle', modelReady: (name: string, file: string, size: string) => `${name} · ${file} · ${size}`,
      modelStillUsed: (name: string, file: string) => `${name} · ${file} · toujours utilisé en attendant`,
      switchNote: (next: string, current: string, size: string) => `Une fois le modèle ${next} vérifié, Ledge l’utilise et supprime le modèle ${current} (${size} libérés).`,
      change: 'Changer', delete: 'Supprimer le modèle',
      accel: 'Accélération', accelHint: 'La carte graphique transcrit environ dix fois plus vite.',
      accelGpu: (gpu: string) => `Carte graphique · ${gpu}`, accelCpu: 'Processeur',
      accelSaved: (label: string) => `Accélération : ${label}`,
      hold: 'Maintenir pour parler',
      holdHint: 'Parlez tant que la touche est enfoncée, relâchez pour finir. Marche dans le champ de réponse et le champ de lancement.',
      holdHintLater: 'Parlez tant que la touche est enfoncée, le texte s’écrit dans le champ actif.',
      holdSaved: (keys: string) => `Maintenir pour parler : ${keys}`,
      takenByField: (keys: string) => `${keys} sert déjà dans les champs de texte. Appuyez sur une autre combinaison.`,
      click: 'Clic sur le micro', clickHint: { toggle: 'Un clic lance l’écoute, un second l’arrête.', hold: 'Maintenez le clic tant que vous parlez, relâchez pour finir.' } as Record<'toggle' | 'hold', string>,
      clickModes: { toggle: 'Marche / arrêt', hold: 'Maintenir' } as Record<'toggle' | 'hold', string>,
      clickSaved: (label: string) => `Clic sur le micro : ${label}`,
      lang: 'Langue', langHint: 'Automatique reconnaît le français et l’anglais dans la même phrase.',
      langs: { auto: 'Automatique', fr: 'Français', en: 'English' } as Record<VoiceLang, string>,
      langSaved: (label: string) => `Langue de la dictée : ${label}`,
      mic: 'Micro', micHint: 'Le niveau bouge quand vous parlez.', micDefault: 'Micro par défaut de Windows',
      micSaved: (name: string) => `Micro : ${name}`,
      send: 'Envoyer en relâchant', sendHint: 'Envoie le message dès la fin de la dictée, sans repasser par le clavier.',
      sendSaved: (on: boolean): string => (on ? 'Envoyer en relâchant activé' : 'Envoyer en relâchant désactivé'),
      vocabulary: 'Vocabulaire', vocabularyHint: 'Les mots que Whisper doit bien écrire : projets, outils, noms propres. Les noms de vos sessions et projets sont déjà inclus.',
      removeWord: (w: string) => `Retirer ${w}`, addWord: 'Ajouter un mot', addWordPlaceholder: 'Ajouter un mot…',
      names: (n: number) => plural(n, `+ ${n} nom de session ou projet`, `+ ${n} noms de sessions et projets`),
      wordAdded: (w: string) => `Vocabulaire : ${w} ajouté`, wordRemoved: (w: string) => `Vocabulaire : ${w} retiré`,
      readyNote: { before: 'Aucun enregistrement audio n’est gardé. Le modèle occupe', in: 'dans', end: '.' },
      folder: '%LOCALAPPDATA%\\Ledge\\models',
      confirmTitle: 'Télécharger le modèle de dictée ?',
      confirmIntro: 'La dictée transcrit votre voix sur ce PC. Elle a besoin d’un modèle Whisper, à télécharger une fois.',
      recommended: '· recommandé',
      modelDesc: { turbo: 'large-v3-turbo. Le meilleur sur le français mêlé de termes techniques.', small: 'small. Plus rapide à télécharger, plus d’erreurs sur les noms propres.' } as Record<ModelId, string>,
      files: { turbo: 'large-v3-turbo', small: 'small' } as Record<ModelId, string>,
      freeAfter: (drive: string) => `Espace libre sur ${drive} après`, storedIn: 'Rangé dans',
      vulkan: (gpu: string) => `${gpu} · Vulkan`,
      metered: 'Connexion limitée détectée. Le téléchargement peut compter dans votre forfait.',
      missing: (size: string) => `Il manque ${size}`,
      download: 'Télécharger et activer',
      units: { gb: 'Go', mb: 'Mo' }
    },
    machines: {
      title: 'Vos machines',
      noteLead: 'Ledge rejoint vos serveurs par SSH, depuis WSL. ', noteShared: 'Liste partagée', noteRest: ' : le daemon local la garde, l’île et Ledge Desktop affichent les mêmes machines.',
      status: { online: 'Connectée', connecting: 'Connexion…', offline: 'Hors ligne', disabled: 'Désactivée' } as Record<'online' | 'connecting' | 'offline' | 'disabled', string>,
      local: 'Cette machine', localKind: 'Local · WSL',
      ssh: (alias: string) => `SSH · ${alias}`,
      version: (v: string | undefined) => (v ? `Ledge ${v}` : 'Version inconnue'),
      sessions: (n: number) => `${n} ${plural(n, 'session', 'sessions')}`,
      reconnect: 'Reconnecter', test: 'Tester', edit: 'Modifier', remove: 'Retirer', cancel: 'Annuler', disable: 'Désactiver', enable: 'Activer',
      disabledHint: 'Ledge ne s’y connecte plus. Ses sessions reviennent quand vous l’activez.',
      add: 'Ajouter une machine',
      // « Cette machine » (#81, docs/mockups/ledge-cross-machine.md, scenarios 10-13): the name other machines give this one.
      /** Another machine whose daemon changed identity (#81, scenarios 14-17): what changed, what waits, and the choice. */
      identity: {
        changed: 'Identité changée',
        title: (m: string) => `${m} a changé d’identité. Ledge ne lui envoie plus rien tant que vous n’avez pas choisi.`,
        why: 'Cela arrive après une réinstallation de Ledge, un ~/.ledge effacé, ou un alias SSH qui pointe vers une autre machine. Si vous ne reconnaissez pas ce changement, ne choisissez rien.',
        before: 'Avant', now: 'Maintenant',
        pending: (n: number, m: string) => (n === 0 ? `Rien n’attend d’être envoyé à ${m}.` : n === 1 ? `1 élément attend d’être envoyé à ${m}.` : `${n} éléments attendent d’être envoyés à ${m}.`),
        send: (n: number) => (n === 1 ? 'Accepter et envoyer l’élément' : `Accepter et envoyer les ${n} éléments`),
        drop: (n: number) => (n === 1 ? 'Accepter et jeter l’élément' : `Accepter et jeter les ${n} éléments`),
        only: 'Accepter la nouvelle identité',
        sent: (m: string, n: number) => (n === 0 ? `Nouvelle identité de ${m} acceptée.` : `Nouvelle identité de ${m} acceptée : ${n === 1 ? '1 élément envoyé' : `${n} éléments envoyés`}.`),
        dropped: (m: string, n: number) => (n === 0 ? `Nouvelle identité de ${m} acceptée.` : `Nouvelle identité de ${m} acceptée : ${n === 1 ? '1 élément jeté' : `${n} éléments jetés`}.`)
      },
      self: {
        title: 'Cette machine', hint: 'Le nom que les autres machines donnent à celle-ci.', field: 'Nom de cette machine',
        writeTo: 'Les sessions des autres machines lui écrivent à ', session: '<nom de session>',
        rule: '. Lettres sans accent, chiffres, point, tiret ou souligné ; 32 au plus.',
        empty: { before: ' Vide : ', after: ', le nom d’hôte de la machine.' },
        refused: (c: string) => `« ${c} » n’est pas permis : lettres sans accent, chiffres, point, tiret ou souligné, sans espace ni « : ».`,
        save: 'Enregistrer',
        saved: (name: string) => `Nom enregistré : ${name}. Les autres machines le verront à leur prochain lien.`
      },
      count: (n: number, max: number) => `${n} ${plural(n, 'machine', 'machines')} · ${max} au plus`,
      addTitle: 'Ajouter une machine',
      editTitle: (label: string) => `Modifier ${label}`,
      label: 'Nom', labelAria: 'Nom de la machine', labelHint: 'Comme il apparaît dans l’atelier et l’île.', labelPlaceholder: 'Serveur de dev',
      alias: 'Alias SSH', aliasHint: 'Nom d’un bloc Host de ~/.ssh/config dans WSL.', aliasPlaceholder: 'gpu-box',
      aliasInvalid: 'Lettres, chiffres, point, tiret ou souligné, sans espace.',
      before: 'Avant d’ajouter un serveur',
      checklist: ['L’alias fonctionne depuis WSL, sans mot de passe.', 'La clé du serveur est déjà approuvée.', 'Node 22+ et tmux sont installés.', 'Ledge est installé et démarré sur le serveur.'],
      probe: 'Tester la connexion', save: 'Enregistrer', saving: 'Enregistrement…',
      optional: 'Le test est facultatif : une machine injoignable peut être enregistrée.',
      probing: 'Connexion à ',
      probeOk: (v: string | undefined, n: number) => `${v ? `Ledge ${v}` : 'Ledge'} répond · ${n} ${plural(n, 'session', 'sessions')}`,
      problem: {
        alias: 'Alias introuvable. Ajoutez un bloc Host pour cet alias dans ~/.ssh/config de WSL.',
        key: 'La clé SSH est refusée. Vérifiez IdentityFile pour cet alias dans ~/.ssh/config de WSL.',
        hostKey: 'La clé du serveur n’est pas encore approuvée. Connectez-vous une fois depuis WSL avec ssh et cet alias.',
        unreachable: 'Le serveur ne répond pas. Il est peut-être éteint, ou hors du réseau.',
        ledge: 'Ledge est absent ou trop ancien sur ce serveur. Installez-le, puis lancez « ledge setup ».',
        stopped: 'Le service Ledge ne tourne pas sur le serveur. Lancez « ledge setup » sur le serveur.',
        local: 'Mettez à jour Ledge sur cette machine pour rejoindre un serveur.',
        other: 'La connexion a échoué.'
      } as Record<SshProblem, string>,
      errors: {
        invalid: 'Vérifiez le nom et l’alias SSH : lettres, chiffres, point, tiret ou souligné, sans espace.',
        duplicate: 'Cet alias est déjà ajouté.',
        full: 'Vous avez atteint 20 machines.',
        offline: 'Le daemon local n’est pas connecté : réessayez dans un instant.',
        timeout: 'Le daemon local n’a pas répondu. Rien n’a changé.',
        refused: 'Le daemon local a refusé cette liste. Rien n’a changé.'
      } as Record<DraftProblem | Exclude<SaveOutcome, 'saved'>, string>,
      added: (label: string) => `${label} ajoutée`,
      edited: (label: string) => `${label} modifiée`,
      removed: (label: string) => `${label} retirée`,
      disabledDone: (label: string) => `${label} désactivée`,
      enabledDone: (label: string) => `${label} activée`,
      confirm: { before: 'Retirer ', after: ' ? Ses sessions disparaissent de la liste, dans l’île comme ici. Rien n’est arrêté ni supprimé sur le serveur.' }
    },
    mobile: {
      connection: 'Connexion',
      access: 'Accès mobile', accessHint: "Ce PC garde une connexion sortante vers le serveur relais. Aucun port n'est ouvert.",
      terminalInput: 'Taper dans les terminaux depuis un appareil lié',
      terminalInputHint: 'Un appareil lié peut prendre la main sur le terminal d’un agent, après la vérification de sa passkey. Sans ce réglage, l’appareil lit le terminal sans pouvoir y taper.',
      relay: 'Serveur relais', relayHint: "L'adresse du serveur que vous et vos appareils utilisez.",
      relayInvalid: 'Adresse refusée : https://, ou http:// pour localhost seulement, sans chemin.',
      account: 'Compte GitHub', accountHint: 'Le compte qui relie ce PC et vos appareils.',
      codeLead: 'Saisissez ce code sur GitHub :',
      codeLabel: (spelled: string) => `Code à saisir sur GitHub : ${spelled}`,
      open: (where: string) => `Ouvrir ${where}`, copy: 'Copier le code', copied: 'Copié',
      waiting: (min: number) => `En attente de la confirmation sur GitHub… · expire dans ${min} min`, cancel: 'Annuler',
      signin: 'Se connecter avec GitHub', signout: 'Se déconnecter',
      notAllowed: "Ce compte GitHub n'est pas autorisé sur ce serveur. Demandez à son administrateur de l'ajouter.", otherAccount: 'Réessayer avec un autre compte',
      signedOut: { other_pc: "Ce PC a été déconnecté : un autre PC s'est connecté avec ce compte. Un compte n'a qu'un PC.", session_invalid: "Ce PC a été déconnecté : la session n'est plus valide." },
      reconnect: 'Se reconnecter',
      /** Why the last sign-in ended without a session; not_allowed has its own well (notAllowed). */
      signinEnded: { failed: 'La connexion à GitHub a échoué. Vérifiez le serveur relais, puis réessayez.', expired: 'Le code a expiré. Recommencez la connexion.', denied: 'La connexion a été refusée sur GitHub.', not_allowed: null } as Record<'failed' | 'expired' | 'denied' | 'not_allowed', string | null>,
      status: 'État',
      states: { off: 'Désactivé', idle: 'Pas encore connecté', online: 'Connecté au relais', connecting: 'Connexion…', offline: 'Hors ligne' },
      retryIn: (s: number) => `Hors ligne · nouvel essai dans ${s} s`,
      idleHint: 'La connexion démarre une fois le compte GitHub confirmé.',
      refusedHint: 'Le serveur a refusé ce compte.',
      outHint: { other_pc: 'Un autre PC a pris la place de celui-ci.', session_invalid: "La session n'est plus valide." },
      unreachable: "Le serveur relais ne répond pas. Vérifiez l'adresse et votre connexion ; Ledge réessaie tout seul.", retry: 'Réessayer',
      devices: 'Appareils', devicesHint: "Un appareil lié peut tout faire : lire, approuver, répondre, écrire. Révoquez-le s'il est perdu.",
      devicesOff: "L'accès mobile est désactivé : vos appareils liés ne peuvent pas se connecter.",
      revoked: ' est révoqué.',
      asks: "demande l'accès", asksLabel: (label: string) => `${label} demande l'accès`, waitingTag: 'En attente', via: (login: string) => `Connecté avec @${login}`,
      compare: 'Comparer le code',
      online: 'En ligne', offline: 'Hors ligne', seenNow: "Vu à l'instant", seenAgo: (d: string) => `Vu il y a ${d}`, linkedOn: (date: string) => `Lié le ${date}`, linkedOnAs: (model: string, date: string) => `${model} · lié le ${date}`,
      rename: 'Renommer', renameLabel: (name: string) => `Renommer ${name}`, nameLabel: 'Nom de l’appareil', save: 'Enregistrer',
      revoke: 'Révoquer', revokeAsk: { before: 'Révoquer ', after: " ? Il perd l'accès tout de suite et devra être lié à nouveau pour revenir." },
      emptyTitle: 'Aucun appareil lié.', emptyBefore: ' Sur votre téléphone ou votre tablette, ouvrez ', emptyAfter: " et connectez-vous avec le même compte GitHub. Un code s'affichera ici et sur l’appareil.",
      unavailable: (error: string) => `L'accès mobile n'a pas démarré sur ce PC : ${error}`,
      outdated: 'Le daemon local est trop ancien pour l’accès mobile : mettez-le à jour.',
      refused: { offline: 'Le daemon local est hors ligne : rien n’a changé.', outdated: 'Le daemon local est trop ancien pour l’accès mobile : mettez-le à jour.' },
      /** Passkey recovery after a reinstall (docs/mockups/ledge-mobile-passkey/passkey-reinstall.html, 5 and 6). */
      view: 'Voir',
      /** The device a toast names when the daemon's state does not hold it yet. */
      someDevice: 'appareil',
      /** When, in the copy below: today it is the time alone, another day its date. */
      when: { today: (time: string) => `aujourd'hui à ${time}`, on: (date: string) => `le ${date}`, at: (time: string) => `À ${time}`, atOn: (date: string, time: string) => `Le ${date} à ${time}`, since: (time: string) => time, sinceOn: (date: string, time: string) => `le ${date} à ${time}` },
      recovered: {
        tag: 'Reconnecté',
        hint: (when: string) => ` · reconnecté avec sa passkey ${when}`,
        well: (d: DeviceWord) => `${upFirst(thisDevice(d))} s'est reconnecté sans code, avec sa passkey, après une réinstallation de l'app. Si ce n'était pas vous, révoquez-le : il perd l'accès tout de suite.`,
        ack: "C'était bien moi",
        toast: (d: DeviceWord) => `${upFirst(theDevice(d))} s'est reconnecté avec sa passkey`
      },
      recoverRefused: {
        tag: 'Tentative refusée',
        well: (at: string, d: DeviceWord) => `${at}, un autre appareil a tenté de prendre la place ${ofDevice(d)} avec sa passkey. Refusé : ${theDevice(d)} était connecté. Une passkey synchronisée par iCloud marche sur tous les appareils Apple du compte ; si ce n'était pas vous, révoquez ${thisDevice(d)}.`,
        ack: 'Compris',
        toast: (d: DeviceWord) => `Reconnexion avec la passkey ${ofDevice(d)} refusée : il est connecté`
      },
      recoverBlocked: {
        well: (failures: number, since: string) => `Reconnexion par passkey bloquée : ${failures} ${plural(failures, 'vérification a échoué', 'vérifications ont échoué')} depuis ${since}. Les appareils liés continuent de marcher, l'appairage avec un code aussi.`,
        unblock: 'Débloquer'
      }
    },
    projects: {
      title: 'Projets',
      onThisPc: 'Sur ce PC', onMachine: (m: string) => `Sur ${m}`, takeOver: 'Reprendre',
      note: 'Un projet regroupe des dépôts de travail, sur une ou plusieurs machines, et leurs conversations. Sa table apparaît dans l’atelier dès qu’un agent y travaille.',
      /** A clone found by its Git origin (#160, docs/mockups/ledge-same-repo-machines.html, card 5). */
      autoChip: 'auto',
      noRepo: 'Aucun dossier : à compléter', addFolder: 'Ajouter un dossier', addFolderLabel: (n: string) => `Ajouter un dossier à ${n}`, edit: 'Modifier', editLabel: (n: string) => `Modifier ${n}`, delete: 'Supprimer', deleteLabel: (n: string) => `Supprimer ${n}`,
      add: 'Nouveau projet',
      rules: 'Dossiers mémorisés',
      rulesNote: 'Quand vous rangez un agent sans projet à une table, Ledge retient son dossier : les prochaines sessions qui y démarrent rejoignent le même projet.',
      rule: (path: string, machine: string) => `${path} sur ${machine}`,
      target: (path: string) => `Projet pour ${path}`,
      forget: 'Oublier', forgetLabel: (path: string) => `Oublier ${path}`,
      empty: 'Aucun dossier mémorisé. Ranger un agent en ajoute un.',
      repointed: (path: string, project: string) => `${path} → ${project}`, forgotten: (path: string) => `${path} oublié`,
      suggest: {
        title: 'Laisser Ledge organiser',
        hint: 'Ledge regarde les dossiers des agents sans projet et les dépôts que vous n’avez rangés nulle part, puis propose des projets.',
        ask: 'Ledge, propose-moi des projets',
        card: (n: string) => `Proposition ${n}`, complete: (n: string) => `Compléter ${n}`,
        reviewCreate: 'Vérifier et créer…', reviewAdd: 'Vérifier et ajouter…', ignore: 'Ignorer',
        empty: 'Tout est déjà rangé : aucun dépôt libre ni agent sans projet à regrouper.',
        allIgnored: 'Toutes les propositions sont ignorées. « Relancer » les remet.'
      },
      refused: {
        offline: 'Le daemon local est hors ligne : rien n’a changé.', outdated: 'Le daemon local est trop ancien pour les projets : mettez-le à jour.',
        invalid: 'Le daemon a refusé ce changement. Rien n’a changé.', timeout: 'Le daemon n’a pas confirmé ce changement.'
      } as Record<'offline' | 'outdated' | 'invalid' | 'timeout', string>
    },
    island: {
      bannerTitle: 'L’île n’a plus de réglages à elle.',
      bannerBody: 'Elle vous prévient quand un agent a besoin de vous : autoriser ou répondre d’un geste, ou ouvrir la session dans Ledge Desktop.',
      outdated: 'Le daemon local est trop ancien pour les réglages de l’île : mettez-le à jour.',
      show: 'Afficher l’île', showHint: 'Elle sort du haut de l’écran quand un agent a besoin de vous. Masquée, Ledge Desktop continue de vous prévenir.', shown: 'Île affichée', hidden: 'Île masquée',
      preview: 'Aperçu de l’île',
      caption: {
        dnd: 'Ne pas déranger : rien ne s’ouvre, les demandes attendent dans Ledge Desktop.',
        rest: 'Au repos, rien n’est à l’écran. L’île s’ouvre ici sur une demande.',
        hidden: 'L’île est masquée. Ledge Desktop continue de vous prévenir.'
      },
      screen: 'Écran', screens: { primary: 'Principal', nth: (n: number) => `Écran ${n}`, missing: 'Débranché' },
      screenHint: (size: string | null) => (size ? `L’île se pose en haut de cet écran (${size}).` : 'L’île se pose en haut de cet écran.'),
      screenSaved: { primary: 'Écran principal', nth: (n: number) => `Écran ${n}` },
      position: 'Position de l’île', positionHint: 'Au centre du bord supérieur, ou décalée au quart de l’écran pour laisser libres les titres et les onglets.',
      positions: { left: 'À gauche', center: 'Centre', right: 'À droite' } as Record<'left' | 'center' | 'right', string>, positionSaved: (p: string) => `Position : ${p}`,
      islandScale: 'Taille de l’île', islandScaleHint: 'L’île et ses cartes, en haut de l’écran.', islandScaleSaved: (label: string) => `Taille de l’île ${label}`,
      does: 'Ce que fait l’île', doesNote: 'Les demandes d’accord et les questions s’affichent toujours dans l’île. Le reste est à votre choix.',
      quick: 'Autoriser et répondre depuis l’île', quickHint: 'Autoriser, refuser (Y / N) ou répondre en une ligne sans ouvrir Ledge Desktop.', quickOn: 'Réponses rapides dans l’île', quickOff: 'Réponses dans Ledge Desktop seulement',
      finished: 'Avis quand un agent a terminé', finishedHint: 'La carte « Terminé » de 6 s, avec le début de sa réponse.', finishedOn: 'Avis de fin de tâche', finishedOff: 'Pas d’avis de fin de tâche',
      shortcut: 'Raccourci pour rouvrir une demande', shortcutHint: 'Rouvre la plus ancienne demande en attente, partout dans Windows.', recordingHint: 'Appuyez sur la combinaison voulue. Échap pour annuler.',
      recorder: (keys: string) => `Raccourci pour rouvrir une demande : ${keys}. Modifier`, press: 'Appuyez…', edit: 'Modifier', cancel: 'Annuler',
      needsModifier: 'Ajoutez Ctrl, Alt ou ⊞ : le raccourci doit marcher partout dans Windows.', shortcutSaved: (keys: string) => `Rouvrir une demande : ${keys}`,
      /** The reopen shortcut's conflicts (mockup ledge-shortcuts, states 6 to 8, and its complement). */
      keyNotGlobal: 'Cette touche ne peut pas servir de raccourci dans tout Windows : choisissez une lettre, un chiffre ou une touche de fonction.',
      takenByLedge: (keys: string, what: string) => `${keys} sert déjà à « ${what} ». Appuyez sur une autre combinaison.`,
      takenOutside: (keys: string, old: string) => `${keys} est déjà pris par Windows ou une autre application. ${old} reste actif.`,
      islandSilent: (old: string) => `L’île n’a pas répondu : ${old} reste actif. Réessayez dans un instant.`,
      startupInactive: (keys: string) => `${keys} n’est pas actif : Windows ou une autre application l’utilise déjà. Choisissez-en un autre.`,
      /** How a stored key name (`Ctrl Alt Shift Win L`) is shown. */
      keyNames: { Shift: 'Maj', Win: '⊞' } as Record<string, string>,
      refused: {
        offline: 'Le daemon local est hors ligne : rien n’a changé.', outdated: 'Le daemon local est trop ancien pour les réglages de l’île : mettez-le à jour.',
        invalid: 'Le daemon a refusé ce changement. Rien n’a changé.', timeout: 'Le daemon n’a pas confirmé ce changement.'
      } as Record<'offline' | 'outdated' | 'invalid' | 'timeout', string>
    },
    shortcuts: {
      global: 'Partout dans Windows', globalNote: 'Ledge réserve ces combinaisons dans tout Windows, même quand Ledge Desktop est fermé dans la zone de notification : les autres applications ne les reçoivent plus.',
      globalRows: { island: 'Rouvrir la plus ancienne demande', newSession: 'Nouvelle session', theme: 'Thème, clair ou sombre' },
      /** The island's own keys (mockup ledge-shortcuts, « Dans l'île »): they act on an open card that has the focus. */
      island: 'Dans l’île',
      islandNote: (keys: string) => `Quand une carte de l’île est ouverte et a le focus : après ${keys}, ou un clic sur l’île. Les lettres n’agissent jamais pendant la saisie d’une réponse.`,
      islandRows: {
        yn: 'Autoriser / refuser la demande, si les réponses rapides sont activées', digits: 'Choisir une réponse proposée', open: 'Ouvrir dans Ledge Desktop',
        dnd: 'Activer Ne pas déranger', dndHint: 'L’île se replie. Coupez-le depuis la cloche de la barre de titre ou l’icône de la zone de notification.',
        esc: 'Replier l’île ; la demande reste en attente'
      },
      /** A shortcut Windows did not give the island at startup (another application holds it). */
      inactive: 'Inactif', inactiveHint: 'Windows ou une autre application utilise déjà ces touches.', navInactive: 'Un raccourci n’est pas actif',
      edit: 'Modifier', editLabel: 'Modifier le raccourci de l’île',
      title: 'Dans Ledge Desktop',
      note: 'Y et N n’agissent que sur la demande épinglée de la session ouverte, jamais pendant la saisie.'
    },
    notes: {
      title: 'Notes', intro: 'Une session lancée par Ledge reçoit l’index des notes de son projet, et en lit une avec `ledge brain <nom>`.',
      count: (n: number) => (n === 1 ? '1 note' : `${n} notes`), openFolder: 'Ouvrir le dossier', openFolderHint: 'Un terminal s’ouvre dans le dossier des notes.',
      loading: 'Lecture des notes…', failed: 'Ledge n’a pas pu lire les notes.', none: 'Aucune note. Ajoute des fichiers Markdown dans ce dossier, avec un en-tête `title` et `when` si tu veux.',
      // #40 PR 4 (the owner's choice A, 11/27 19:25Z): a « chat only » note, which the sessions do not read.
      noLongerRead: 'Plus lue',
      when: (w: string) => `Quand la lire : ${w}`, firstLine: (l: string) => `Première ligne : ${l}`,
      allProjects: 'Tous les projets', projects: (list: string) => `Projets : ${list}`,
      checked: (d: string) => `vérifiée le ${d}`, modified: (d: string) => `modifiée le ${d}`, old: 'ancienne', additions: (n: number) => (n === 1 ? '1 ajout' : `${n} ajouts`), truncated: 'longue : seul le début est lu',
      open: 'Ouvrir', close: 'Fermer', checkToday: 'Vérifiée aujourd’hui', flagged: 'À revoir', flagBy: (by: string, d: string) => `${by}, le ${d}`, unflag: 'Effacer le signalement',
      readFailed: 'Ledge n’a pas pu lire cette note.', footer: 'Les projets et la date se règlent dans l’en-tête de la note (`projects`, `checked`). Une note devient « ancienne » après 60 jours sans vérification ni modification.',
      done: { checked: (name: string) => `${name} : vérifiée aujourd’hui`, unflag: (name: string) => `${name} : signalement effacé` }
    },
    about: {
      tagline: 'Une nouvelle façon de travailler avec vos agents. L’île et Ledge Desktop, une seule application.',
      versions: 'Versions', app: 'Ledge Desktop', daemon: (label: string) => `Daemon · ${label}`,
      install: { npm: 'npm', git: 'clone git', unknown: 'installation inconnue' } as Record<DaemonInfo['install'], string>,
      unknown: 'Version inconnue', behindTag: 'À mettre à jour', latest: 'Dernière version', latestUnknown: 'Pas encore vérifiée',
      behind: (names: readonly string[]) => `${new Intl.ListFormat('fr', { type: 'conjunction' }).format(names)} ${plural(names.length, 'n’a', 'n’ont')} pas la dernière version.`,
      updateDaemon: (label: string) => `Mettre à jour le daemon · ${label}`, updateDaemonHint: (label: string, v: string) => `Le daemon de ${label} passe à Ledge ${v}, puis redémarre.`, update: 'Mettre à jour',
      log: (label: string) => `Journal du daemon · ${label}`,
      step: {
        sent: (label: string, v: string, auto: boolean) => auto ? `Mise à jour automatique du daemon de ${label} : ${v}` : `Demande envoyée au daemon de ${label} : ${v}`,
        installing: 'Installation de la nouvelle version…',
        restarting: 'Redémarrage du daemon…',
        done: (v: string) => `Daemon à jour : ${v}`
      },
      failed: {
        'git-install': 'Votre daemon tourne depuis un clone git : mettez-le à jour vous-même.',
        'no-systemd': 'Le daemon ne tourne pas comme service : il ne peut pas se relancer seul.',
        'sessions-at-risk': 'Vos sessions tournent dans le service du daemon : un redémarrage les fermerait. Fermez-les, ou redémarrez WSL, puis réessayez.',
        'npm-failed': 'Le daemon n’a pas pu se mettre à jour. Rien n’a changé.',
        'setup-failed': 'La nouvelle version est installée, mais ledge setup a échoué. Lancez-le dans WSL pour finir la mise à jour :',
        busy: 'Une mise à jour est déjà en cours.',
        offline: 'Ce daemon n’est pas connecté : rien n’a été envoyé.',
        timeout: 'Le daemon ne répond plus.'
      } as Record<UpdateFailure | 'setup-failed' | 'offline' | 'timeout', string>,
      timeoutCommand: 'systemctl --user status ledge-daemon',
      manualUnknown: 'Ledge ne sait pas comment votre daemon a été installé : mettez-le à jour vous-même.'
    }
  },
  chunkFailed: 'Cette partie de Ledge n’a pas pu se charger. Relancez l’application.',
  close: 'Fermer',
  modalTitles: { launch: 'Nouvelle session' },
  /** Writing to a whole project, or to the sessions selected in the sidebar (broadcast spec): one message, each recipient gets it in its queue. */
  // Issue #9 (docs/mockups/ledge-report.html) : « Signaler », le formulaire Bug ou Idée, les signalements des agents.
  report: {
    tip: 'Signaler un bug ou proposer une idée', title: 'Signaler',
    kinds: 'Type de signalement', bug: 'Bug', bugSub: 'quelque chose ne marche pas', idea: 'Idée', ideaSub: 'un besoin, une amélioration',
    tTitle: 'Titre', tTitlePh: 'En une phrase', optional: 'facultatif',
    happened: 'Ce qui s’est passé', happenedPh: 'Ce que vous avez vu, avec le message s’il y en a un',
    expected: 'Ce qui était attendu', expectedPh: 'Ce qui aurait dû se passer', repro: 'Comment le reproduire', reproPh: '1. …  2. …  3. …',
    need: 'Le besoin', needPh: 'Ce qui vous manque, ou ce qui est pénible aujourd’hui', context: 'Le contexte', contextPh: 'Quand ça arrive, sur quel écran, avec quel outil',
    proposal: 'Une proposition', proposalPh: 'Comment vous le verriez',
    attached: 'Joint au signalement', attachedSub: 'retirez ce que vous ne voulez pas envoyer',
    items: { desktop: 'Ledge Desktop', daemon: 'daemon', system: 'Système', tool: 'Outil de la session', session: 'session', project: 'projet' } as Record<'desktop' | 'daemon' | 'system' | 'tool' | 'session' | 'project', string>,
    remove: (k: string) => `Retirer ${k}`, putBack: (k: string) => `Remettre ${k}`,
    log: 'Ajouter un extrait du journal du daemon', logSub: 'Les 50 dernières lignes, relues pour retirer chemins personnels et jetons.', logSee: 'Voir l’extrait',
    never: 'Rien d’autre ne part : ni conversation, ni jeton, ni fichier.',
    dest: 'Sera créée sur', label: 'label', destBy: 'avec votre compte GitHub',
    cancel: 'Annuler', create: 'Créer l’issue', creating: 'Création…', openGh: 'Ouvrir sur GitHub',
    noGh: 'gh n’est pas connecté sur cette machine : GitHub s’ouvre avec le signalement prérempli, vous le validez là-bas.',
    created: (n: number) => `Issue #${n} créée sur kl-ledge/ledge.`, open: 'Ouvrir',
    titleEmpty: 'Donnez un titre au signalement.',
    logStale: 'L’extrait du journal a été mis à jour : relisez-le, puis créez l’issue.',
    failed: (why: string) => `Le signalement n’est pas parti : ${why}`, silent: 'le daemon n’a pas répondu.', stale: 'ce signalement n’est plus ouvert.', invalid: 'le daemon l’a refusé.',
    agentBug: (n: string) => `${n} signale un bug`, agentIdea: (n: string) => `${n} propose une idée`, from: 'session', proj: 'projet',
    approve: 'Créer l’issue', edit: 'Modifier avant', ignore: 'Ignorer', pill: 'signalement',
    agentWhy: 'Rien ne part sur GitHub sans votre clic. « Modifier avant » ouvre le formulaire prérempli.'
  },
  broadcast: {
    project: 'Écrire à tout le projet…', selection: (n: number) => `Écrire aux ${n} sessions…`, title: (label: string) => `Écrire à ${label}`,
    send: 'Envoyer', cancel: 'Annuler', field: 'Message', picked: 'Sessions sélectionnées',
    sent: (n: number, names: string) => `Remis à ${n} ${plural(n, 'session', 'sessions')} : ${names}`, refused: (list: string) => `Refusé : ${list}`,
    silent: 'Aucune machine n’a répondu. Envoyer à nouveau ne l’écrira pas deux fois.'
  },
  search: {
    title: 'Aller à une session', placeholder: 'Agent, tâche, projet ou machine…', empty: 'Aucune session ne correspond à cette recherche.', results: 'Sessions',
    browse: 'Parcourir', open: 'Ouvrir', enter: 'Entrée', escape: 'Échap', newSession: 'Nouvelle session'
  },
  shortcuts: {
    title: 'Raccourcis clavier',
    intro: 'Actifs lorsque la fenêtre a le focus. Les touches de navigation restent disponibles pour la saisie et le terminal lorsqu’ils ont le focus.',
    outro: 'Ctrl / ⌘ K ouvre la recherche depuis n’importe quelle vue. Y et N n’agissent que sur la demande épinglée de la session ouverte, jamais pendant la saisie.',
    rows: [['Ctrl / ⌘ K','Rechercher et ouvrir une session'],['Ctrl ,','Ouvrir les réglages'],['Alt 1…9','Accès direct aux sessions principales'],['Alt ← / →','Session précédente / suivante'],['J / K ou ↓ / ↑','Parcourir les sessions (atelier)'],['Entrée','Ouvrir la session sélectionnée'],['← / →','Plier / déplier un projet (barre latérale)'],['Alt ↑ / ↓','Monter / descendre la session ou le projet (barre latérale)'],['Alt Début','En haut du projet, ou de la liste (barre latérale)'],['E','Archiver la session sélectionnée'],['H','Seulement les projets avec un agent actif, ou tous (barre latérale)'],['Ctrl ⇧ E','Aller à la barre latérale'],['N','Nouvelle session'],['+ / −','Zoomer / dézoomer l’atelier'],['0','Ajuster l’atelier à l’écran'],['Ctrl + molette / pincer','Zoomer sous le pointeur ou les doigts'],['Espace + glisser','Déplacer la vue'],['R','Écrire une réponse à l’agent'],['Y / N','Autoriser / refuser la demande en attente'],['1…9','Choisir une réponse proposée'],['J / K','Fichier suivant / précédent (onglet Modifications)'],['Ctrl `','Basculer entre le fil et l’écran de l’agent, le clavier suit'],['Maj + glisser, puis Ctrl C','Copier depuis un terminal'],['Échap','Fermer le menu ou la fenêtre, ou revenir en arrière (détail d’une tâche, filtre de l’atelier)'],['?','Afficher ces raccourcis']] as ReadonlyArray<readonly [string, string]>,
    /** Interface IDE only: the tab keys (VS Code's), after the others. */
    ide: { title: 'Onglets et groupes', rows: [['Ctrl W','Fermer l’onglet, ou le groupe vide'],['Ctrl ⇧ T','Rouvrir le dernier onglet fermé'],['Ctrl Tab / Ctrl ⇧ Tab','Onglet suivant / précédent du groupe'],['Ctrl Pg↓ / Pg↑','Onglet suivant / précédent du groupe'],['Ctrl 1…9','Aller au groupe N, depuis un terminal aussi'],['Ctrl ⇧ `','Sortir du terminal vers son onglet (← / → parcourent les onglets), ou y revenir'],['Ctrl Alt ← / →','Déplacer l’onglet vers le groupe de gauche / de droite'],['Ctrl Alt ↑ / ↓','Déplacer l’onglet vers le groupe du haut / du bas'],['Ctrl \\','Diviser à droite'],['Ctrl B','Afficher / masquer la barre latérale'],['Ctrl J','Afficher / masquer le panneau du bas (terminaux)'],['Ctrl /','Ouvrir ou fermer Tâches']] as ReadonlyArray<readonly [string, string]> }
  },
  tray: { open: 'Ouvrir Ledge Desktop', newSession: 'Nouvelle session', dnd: 'Ne pas déranger', dndOff: 'Réactiver les alertes', quit: 'Quitter Ledge Desktop' },
  notify: {
    approval: (name: string) => `${name} attend votre accord`,
    question: (name: string) => `${name} a une question`,
    finished: (name: string) => `${name} a terminé`,
    failed: (name: string) => `${name} a rencontré une erreur`,
    manyTitle: 'Votre équipe',
    many: (n: number) => `${n} sessions vous attendent ou ont terminé`,
    /** A pairing waits for its code to be compared (the dialog « Lier un appareil »); the body is the device's label. */
    pairing: "Un appareil demande l'accès",
    /** A session put a decision to the user (`ledge task give ledge …`); the body is its title. */
    decision: (name: string) => `${name} attend votre décision`
  },
  /** The dialog « Lier un appareil » (docs/mockups/mobile-access, scenario « pairing »). */
  pairing: {
    title: 'Lier un appareil',
    intro: { before: 'Un appareil connecté avec votre compte ', after: " demande l'accès à vos agents." },
    introNoAccount: "Un appareil demande l'accès à vos agents.",
    codeLabel: 'Code de liaison',
    codeSpelled: (spelled: string) => `Code de liaison : ${spelled}`,
    /** « l’iPad », « l’iPhone », « l’appareil » after a pairing's label. */
    the: (label: string) => { const m = /^(iPad|iPhone)\b/.exec(label); return m ? `l’${m[1]}` : 'l’appareil'; },
    check: (the: string) => `Vérifiez que ${the} affiche exactement ce code. Approuvez ici, puis confirmez sur ${the}.`,
    warn: "Si les codes diffèrent, refusez : quelqu'un d'autre tente de se lier.",
    expiresIn: (left: string) => `expire dans ${left}`,
    deny: 'Refuser', approve: 'Approuver',
    approved: { strong: 'Approuvé sur ce PC.', rest: (the: string) => ` Confirmez maintenant sur ${the}.` },
    linked: { strong: (label: string) => `${label} est lié.`, rest: ' Il apparaît dans Réglages › Accès mobile › Appareils.' },
    expired: (the: string) => `La demande a expiré. Recommencez depuis ${the}.`,
    replace: (name: string) => `Remplacer l’ancien « ${name} »`, replaceHint: (seen: string, date: string) => `${seen} · lié le ${date} · il sera révoqué`,
    close: 'Fermer'
  },
  atelier: {
    table: (name: string) => `Table ${name}`,
    conversations: (name: string) => `Conversations du projet ${name}`,
    actions: (name: string) => `Actions du projet ${name}`, actionsTitle: 'Actions du projet',
    edit: 'Modifier le projet',
    newSession: 'Nouvelle session', newSessionAt: (name: string) => `Nouvelle session à la table ${name}`,
    isolate: (name: string) => `Isoler le projet ${name}`, isolateLabel: 'Isoler cette table', showAll: 'Voir tous les projets',
    more: (n: number) => `+${n} à cette table`, moreTitle: 'Voir tous les agents du projet',
    seat: (name: string, task: string, machine: string) => `${name}, ${task}, ${machine}`,
    helperSeat: (kind: string, parent: string, task: string) => `${kind}, sous-agent de ${parent} : ${task}`,
    offline: 'Hors ligne',
    taskTo: { give: (n: string) => `Tâche → ${n}`, pass: (n: string) => `Passée → ${n}`, done: (n: string) => `Terminée → ${n}`, refuse: (n: string) => `Refusée → ${n}`, cancel: (n: string) => `Annulée → ${n}` } satisfies Record<TransmissionOp, (n: string) => string>,
    taskLabel: (op: TransmissionOp, from: string, to: string, title: string) => `${{
      give: `${from} confie « ${title} » à ${to}`, pass: `${from} passe « ${title} » à ${to}`, done: `${from} rend « ${title} » à ${to}, terminée`,
      refuse: `${from} refuse « ${title} », rendue à ${to}`, cancel: `${from} annule « ${title} » pour ${to}`
    }[op]}. Voir la tâche`,
    messageTo: (n: string) => `à ${n}`,
    messageLabel: (sender: string, n: string, summary: string) => `${sender} écrit à ${n} : ${summary}. Ouvrir l’échange`,
    watching: (n: number) => plural(n, `Je veille sur ${n} agent.`, `Je veille sur ${n} agents.`),
    assistant: 'Votre assistant',
    unassignedHint: 'Ledge ne relie ces sessions à aucun projet. Glissez-les vers une table, ou utilisez « Ranger dans… ».',
    empty: {
      title: (name: string) => `Aucun agent à la table ${name}`,
      body: (where: string) => `La table apparaîtra dès qu'une session démarre dans ${where}.`,
      noRepo: 'ce projet'
    },
    legend: { working: 'En cours', approval: 'Votre accord', question: 'Une question', done: 'Terminé ou hors ligne', helper: 'Un petit bot est un sous-agent.' }
  },
  filing: {
    moveTo: 'Ranger dans…', newProject: 'Nouveau projet…', from: (folder: string) => `À partir de ${folder}`,
    grip: 'Glisser vers une table pour le ranger',
    dropHelp: (name: string) => `Déposez sur un projet pour y ranger ${name}.`,
    dropHere: 'Déposer ici', dropNow: (name: string) => `Lâcher pour asseoir ${name}`,
    joined: (name: string, table: string) => `${name} rejoint la table ${table}. Ledge s'en souviendra pour ce dossier.`,
    /** Issue #127: the session alone, its folder left where it was. */
    joinedAlone: (name: string, table: string) => `${name} rejoint la table ${table}.`,
    withFolder: (project: string) => `${project} avec son dossier`, withFolderShort: '…avec son dossier',
    withFolderHint: 'Les autres sessions de ce dossier suivront.',
    offline: (name: string) => `Impossible de ranger ${name} : le daemon Ledge local n'est pas joignable.`,
    outdated: (name: string) => `Impossible de ranger ${name} : mettez à jour le daemon Ledge local, il ne connaît pas encore les projets.`,
    invalid: (name: string) => `Impossible de ranger ${name} : Ledge ne peut pas mémoriser ce dossier.`,
    unconfirmed: (name: string) => `${name} n'a pas été rangé : Ledge n'a pas confirmé. Réessayez.`
  },
  /** A decision a session put to the user (`ledge task give ledge …`), answered from the Tasks view (task.answer). */
  decision: {
    asks: (giver: string) => `${giver} attend votre décision`, answer: 'Répondre',
    form: (title: string) => `Réponse à « ${title} »`, field: 'Votre réponse', placeholder: 'Écrivez votre réponse, ou choisissez une option…', options: 'Options proposées',
    send: 'Envoyer la réponse', cancel: 'Annuler',
    review: (giver: string) => `Votre réponse à ${giver}, telle qu’elle partira. Une réponse ne se reprend pas.`, confirm: 'Confirmer l’envoi', edit: 'Modifier', sending: 'Envoi…',
    failed: (reason: string) => `Réponse refusée : ${reason}`,
    silent: 'Ledge n’a pas confirmé la réponse. Regardez la tâche avant de réessayer.',
    note: {
      add: (giver: string, note: string) => `${giver} propose d’ajouter à la note ${note}`, create: (giver: string, note: string) => `${giver} propose une nouvelle note ${note}`,
      flag: (giver: string, note: string) => `${giver} signale la note ${note} comme fausse ou périmée`, source: (s: string) => `Source : ${s}`,
      yes: 'Ajouter', edit: 'Modifier', no: 'Refuser', mark: 'Marquer à revoir', ignore: 'Ignorer', createYes: 'Créer la note', editYes: 'Ajouter ce texte', cancel: 'Annuler',
      field: 'Le texte ajouté sous « Ajouts »', titleField: 'Titre', whenField: 'Quand la lire', sending: 'Envoi…', failed: (reason: string) => `Refusé : ${reason}`
    }
  },
  /** The Tasks view (#40 D3): the former right panel's « Tâches » texts, and a task's state. */
  tasks: {
    filters: 'Filtres', all: 'Toutes', open: 'Ouvertes', closed: 'Closes', giver: 'Donneur', anyGiver: 'Tous', ledge: 'Ledge', sessions: 'Les sessions', decisions: 'Décisions',
    none: 'Aucune tâche.', result: 'Résultat', reason: 'Raison', log: 'Historique', from: (giver: string, owner: string) => `de ${giver} à ${owner}`, close: 'Fermer',
    // Le panneau de droite de l'IDE (lot 12, docs/mockups/ledge-ide-tasks-history.html) : le retour du détail, les listes filtrée et en attente.
    back: 'Tâches', noneFiltered: 'Aucune tâche avec ces filtres.', clearFilters: 'Effacer les filtres',
    connecting: 'Connexion au daemon local…', offline: 'Daemon local hors ligne : la liste est celle du dernier relevé.',
    // A task's state (the chat's « task.state » of before), in the Tasks view and a session's pinned task.
    state: { open: 'à prendre', taken: 'prise', done: 'finie', refused: 'refusée', dropped: 'abandonnée' },
    /** A task given to another machine (#81), on the giver's copy: no news while that machine's link is down, its result
     *  probably lost past the 90 days the owner keeps a closed task, and when its state was last told. */
    noNews: (m: string, since: string) => `sans nouvelles de ${m} depuis ${since}`,
    lost: 'résultat probablement perdu',
    seenAt: (when: string) => `état vu à ${when}`,
    // « depuis le 1er sept. » already ends the sentence: no second full stop.
    noNewsWell: (m: string, since: string) => `Sans nouvelles de ${m} depuis ${since.replace(/\.?$/, '.')} La tâche avance peut-être là-bas : son état se met à jour quand ${m} répond.`,
    lostWell: (m: string, since: string) => `Sans nouvelles de ${m} depuis ${since.replace(/\.?$/, '.')} ${m} ne garde une tâche close que 90 jours : son résultat est probablement perdu. Le prochain lien le dira.`,
    expiredLog: (m: string) => `expirée sur ${m} avant que son résultat te parvienne`,
    /** A day before today: « 1er sept. » in a date, « le 1er sept. » after « depuis ». */
    day: (d: Date) => `${d.getDate() === 1 ? '1er' : d.getDate()} ${['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'][d.getMonth()]}`,
    since: (day: string) => `le ${day}`
  },
  handover: {
    nearShort: (name: string, pct: number) => `${name} · contexte ${pct} %`, nearHint: 'limite proche', failedShort: (name: string) => `Relève de ${name} échouée`, retry: 'Réessayer',
    failed: (name: string, why: string) => `Relève de ${name} échouée : ${why}`,
    pass: 'Passer le relais', passTitle: 'Une nouvelle session prend sa place : il écrit son bilan, ses tâches lui sont passées',
    gauge: (pct: number) => `contexte ${pct} %`,
    state: { briefing: 'relève : bilan demandé', launching: 'relève : lancement…', done: 'relevée', failed: 'relève échouée' } as Record<'briefing' | 'launching' | 'done' | 'failed', string>,
    relievedBy: (name: string) => `relevée par ${name}`, relieves: (name: string) => `relève de ${name}`,
    refused: (why: string) => `Relève refusée : ${why}`, auto: 'par Ledge'
  },
  rooms: { rigRoom: (kind: 'rig' | 'kernel', name: string) => (kind === 'kernel' ? (name === 'ledge' ? 'Salle de la coordination' : 'Salle du kernel OpenRig') : `Salle du rig ${name}`), kernel: 'Kernel', coordination: 'Coordination', coordinationWhere: 'OpenRig · Ledge, coordinateur', kernelWhere: 'OpenRig · opérateur, advisor, file', rigWhere: (folder: string, project: string | null) => `rig · ${folder}${project ? ` · projet ${project}` : ''}`, manageRig: 'Gérer', 
    room: (name: string) => `Pièce ${name}`,
    plaqueCounts: (sessions: number) => plural(sessions, `${sessions} session`, `${sessions} sessions`),
    waiting: (n: number) => plural(n, `${n} attend`, `${n} attendent`), working: (n: number) => plural(n, `${n} au travail`, `${n} au travail`),
    roomMenu: (name: string) => `Actions de la pièce ${name}`, roomMenuTitle: 'Actions de la pièce',
    newSessionHere: 'Nouvelle session ici', entrance: 'ENTRÉE'
  },
  zoom: {
    bar: "Zoom de l'atelier", out: 'Dézoomer', outTitle: 'Dézoomer (−)', in: 'Zoomer', inTitle: 'Zoomer (+)',
    reset: 'Revenir à 100 %', fit: 'Ajuster', fitTitle: 'Tout voir (0)', hint: 'Ctrl + molette ou pincer · glisser le sol · double-clic sur une table'
  },
  list: {
    buckets: { decide: 'À décider', running: 'En cours', done: 'Terminés', offline: 'Hors ligne' } as Record<Bucket, string>,
    filter: 'Filtrer les sessions', filterPlaceholder: 'Agent, tâche, machine, dépôt…', clearFilter: 'Effacer le filtre',
    chips: 'Filtrer par état', all: 'Tous',
    groupBy: 'Grouper par', groupLabel: 'Grouper', groups: { project: 'Projet', machine: 'Machine', state: 'État' } as Record<GroupBy, string>,
    comfy: 'Lignes confortables', tight: 'Lignes compactes',
    collapse: (name: string) => `Replier ${name}`, expand: (name: string) => `Déplier ${name}`, only: (name: string) => `Voir seulement ${name}`,
    branch: (b: string) => `Branche ${b}`,
    newSessionIn: (name: string) => `Nouvelle session dans ${name}`,
    tally: {
      decide: (n: number) => `${n} à décider`, running: (n: number) => `${n} en cours`,
      done: (n: number) => plural(n, `${n} terminé`, `${n} terminés`), offline: (n: number) => `${n} hors ligne`
    } as Record<Bucket, (n: number) => string>,
    unassignedHelp: 'Glissez vers un projet, ou « Ranger dans… ».',
    grip: 'Glisser vers un projet',
    dropHelp: 'Déposez sur un projet de la barre latérale ou sur son groupe.',
    dropNow: (name: string) => `Lâcher pour ranger ${name}`,
    row: (name: string, task: string, state: string, ctx: string) => `${name}, ${task}, ${state}, ${ctx}`,
    kids: {
      show: (n: number) => plural(n, `Afficher ${n} sous-agent`, `Afficher ${n} sous-agents`),
      hide: (n: number) => plural(n, `Masquer ${n} sous-agent`, `Masquer ${n} sous-agents`),
      count: (n: number) => plural(n, `${n} sous-agent`, `${n} sous-agents`)
    },
    empty: {
      projectTitle: (name: string) => `Aucune session dans ${name}`,
      projectBody: (where: string) => `Le projet se remplira dès qu’une session démarre dans ${where}.`,
      noneTitle: 'Aucune session', noneBody: 'Lancez une session pour la voir ici.',
      noMatch: 'Aucune session ne correspond', clear: 'Effacer les filtres',
      /** `chip`: the chosen chip's label in lower case, null for « Tous ». `none`: « Sans projet » when that project filter is on and nothing else narrows the List. */
      noMatchBody: (q: string, chip: string | null, none: string | null = null) => (!q && !chip && none ? `Rien dans « ${none} ».` : q && chip ? `Rien pour « ${q} » parmi les sessions « ${chip} ».` : q ? `Rien pour « ${q} ».` : `Rien parmi les sessions « ${chip} ».`)
    },
    foot: { walk: 'parcourir', open: 'ouvrir', filter: 'filtrer', note: 'les demandes en attente passent en tête de chaque groupe.' },
    enter: 'Entrée',
    allow: 'Autoriser', deny: 'Refuser', reply: 'Répondre', open: 'Ouvrir', openTitle: 'Ouvrir la session (Entrée)',
    when: {
      now: 'à l’instant', wait: (d: string) => `depuis ${d}`, ago: (d: string) => `il y a ${d}`,
      requestNow: 'Demande reçue à l’instant', waitTitle: (d: string) => `En attente depuis ${d}`,
      activityNow: 'Dernière activité à l’instant', activityAgo: (d: string) => `Dernière activité il y a ${d}`,
      seenAgo: (d: string) => `Vu pour la dernière fois il y a ${d}`,
      units: { min: 'min', h: 'h', d: 'j' }
    }
  },
  decisions: {
    failed: (name: string, message: string) => `Décision non transmise à ${name} : ${message}`,
    unconfirmed: (name: string) => `Ledge n’a pas vu la décision pour ${name} aboutir. Ouvrez la session pour vérifier.`,
    replyFailed: (name: string, message: string) => `Réponse non transmise à ${name} : ${message}`,
    replyUnconfirmed: (name: string) => `Ledge n’a pas vu la réponse à ${name} aboutir. Vérifiez le fil.`,
    noteNotTyped: 'Refusé, mais la note n’a pas pu être tapée.'
  },
  manage: {
    menu: {
      label: (name: string): string => `Gérer la session ${name}`, more: 'Gérer la session (clic droit)',
      up: 'Monter', down: 'Descendre', top: 'En haut du projet', topList: 'En haut de la liste', upKey: 'Alt ↑', downKey: 'Alt ↓', topKey: 'Alt Début',
      open: 'Ouvrir la session', terminal: 'Terminal', rename: 'Renommer', moveTo: 'Ranger dans…', end: 'Terminer la session', resume: 'Reprendre la session',
      archive: 'Archiver', endAndArchive: 'Terminer et archiver…', delete: 'Supprimer…',
      kids: (n: number, name: string): string => `${n} ${plural(n, 'sous-agent part', 'sous-agents partent')} avec ${name}.`,
      cannotEnd: (machine: string): string => `${machine} est injoignable : Ledge ne peut pas l’arrêter.`,
      rigOwned: (rig: string) => `Siège du rig ${rig} : arrêtez-le ou relancez-le depuis la page OpenRig`, outsideLedge: 'Lancée hors de Ledge : rattachez-la d’abord.',
      deleteKey: 'Suppr', archiveFinished: 'Archiver les terminées'
    },
    archivedBanner: {
      pill: 'Archivée', title: 'Session archivée',
      body: (ago: string): string => `${ago} · l’agent est arrêté, la conversation est en lecture seule.`,
      restore: 'Remettre à la table', delete: 'Supprimer…', resume: 'Reprendre'
    },
    outdated: (machine: string): string => `Mettez Ledge à jour sur ${machine}`,
    undo: 'Annuler',
    archived: (name: string, kids: number): string => `${name} est archivé${kids > 0 ? ` avec ${kids} ${plural(kids, 'sous-agent', 'sous-agents')}` : ''}.`,
    archivedMany: (n: number): string => `${n} sessions archivées.`,
    refused: (name: string, message: string): string => `${name} : ${message}`,
    confirm: {
      title: {
        end: (names: readonly string[]): string => `Terminer ${names.length === 1 ? names[0] : `ces ${names.length} sessions`} ?`,
        archive: (names: readonly string[]): string => `Terminer et archiver ${names.length === 1 ? names[0] : `ces ${names.length} sessions`} ?`,
        delete: (names: readonly string[]): string => `Supprimer ${names.length === 1 ? names[0] : `ces ${names.length} sessions`} ?`
      },
      body: {
        end: (names: readonly string[]): string => `L’agent s’arrête maintenant, même au milieu d’une tâche. Sa conversation reste lisible et ${names.length > 1 ? 'les sessions restent à leur table, marquées' : 'il reste à sa table, marqué'} « Terminée ».`,
        archive: (names: readonly string[], live: number): string => `${live === 1 && names.length === 1 ? `${names[0]} travaille encore : Ledge l’arrête, puis le range dans les Archives.` : `${live} ${plural(live, 'session travaille', 'sessions travaillent')} encore : Ledge les arrête, puis les range dans les Archives.`} Vous pourrez relire la conversation ou la reprendre plus tard.`,
        delete: (names: readonly string[], live: number, archived: boolean): string => `${names.length > 1 ? `Ces ${names.length} sessions disparaissent` : `${names[0]} disparaît`} de Ledge${archived ? ', archives comprises' : ''} : fil, documents et position à la table. ${live > 0 ? `${live > 1 ? `${live} sessions travaillent` : 'La session travaille'} encore : Ledge ${live > 1 ? 'les' : 'l’'}arrête d’abord. ` : ''}L’historique gardé par l’outil de l’agent sur la machine n’est pas touché.`
      },
      ok: { end: 'Terminer', archive: 'Terminer et archiver', delete: 'Supprimer définitivement' },
      kids: (kind: 'end' | 'archive' | 'delete', kids: number, names: readonly string[]): string => `${kids} ${plural(kids, 'sous-agent', 'sous-agents')} ${kind === 'delete' ? (kids > 1 ? 'sont supprimés' : 'est supprimé') : kind === 'end' ? (kids > 1 ? 's’arrêtent' : 's’arrête') : (kids > 1 ? 'partent' : 'part')} avec ${names.length > 1 ? 'eux' : names[0]}.`,
      offline: (kind: 'end' | 'archive' | 'delete', names: readonly string[]): string => `${names.join(', ')} : machine injoignable. Ledge ${kind === 'delete' ? 'l’oublie' : 'le range'} sans pouvoir l’arrêter ; l’agent s’arrêtera de lui-même ou au retour de la machine.`,
      cancel: 'Annuler'
    }
  },
  session: {
    meta: 'Machine et dépôts',
    metaLine: {
      model: 'Modèle', effort: 'Effort', context: 'Contexte', duration: 'Durée', effortIs: (e: string) => `effort ${e}`,
      atLaunch: 'choisi au lancement', fromTranscript: 'lu dans le transcript',
      tokens: (u: string, w: string, near: number) => `${u} / ${w} jetons · relève à ${near} %`,
      openedAt: (at: string, age: string) => `ouverte à ${at}, il y a ${age}`, seenAt: (at: string, age: string) => `vue par Ledge à ${at}, il y a ${age}`
    },
    /** An OMP seat of OpenRig: no thread, its Terminal view; stopped, its terminal gone (docs/mockups/ledge-openrig-omp.html). */
    rigTerminalOnly: { title: 'Pas de fil pour ce siège.', body: 'Ledge ne lit pas la conversation d’un siège OMP lancé par OpenRig. Sa vue Terminal montre son écran : ce que tu y tapes lui est envoyé.' },
    rigStopped: { title: 'Siège arrêté.', body: 'Son terminal n’existe plus : la page OpenRig montre son rig.' }, badgeStopped: 'Arrêté',
    subagent: 'Sous-agent',
    kidsPill: (n: number) => plural(n, `${n} sous-agent`, `${n} sous-agents`), kidsPillTitle: 'Voir les sous-agents dans la barre latérale',
    /** Active subagents dock above the reply field (docs/mockups/ledge-subagents-dock.html, D1–D7). */
    subagentsDock: {
      label: 'Sous-agents actifs',
      title: 'Sous-agents',
      working: (n: number) => `${n} au travail`,
      waiting: (n: number) => plural(n, `${n} attend`, `${n} attendent`),
      waitsApproval: 'Attend votre accord',
      waitsQuestion: 'Vous pose une question',
      openPage: 'Ouvrir en pleine page'
    },
    views: { label: 'Vue de la session', thread: 'Fil', terminal: 'Terminal', changes: 'Modifications' },
    /** The right panel (Fil | Terminal v3): « ± Modifications », then the shells. */
    panel: { label: 'Panneau : shells et modifications', resize: 'Largeur du panneau', max: 'Agrandir le panneau', unmax: 'Réduire le panneau' },
    changes: {
      files: 'Fichiers modifiés', count: (n: number) => plural(n, `${n} fichier`, `${n} fichiers`), toggle: (n: number) => `Fichiers · ${n}`,
      labels: { add: 'Ajouté', edit: 'Modifié', write: 'Réécrit', delete: 'Supprimé', rename: 'Renommé' } as Record<Change, string>,
      letters: { add: 'A', edit: 'M', write: 'M', delete: 'D', rename: 'R' } as Record<Change, string>,
      empty: 'Aucun fichier modifié', emptyCursor: 'Cursor Agent ne transmet pas les fichiers qu’il touche.',
      emptyBody: (n: string) => `${n} n’a encore rien modifié dans cette session.`,
      copy: 'Copier le chemin', copied: (p: string) => `Chemin copié : ${p}`,
      prev: 'Fichier précédent', next: 'Fichier suivant',
      createdBy: 'Créé par', changedBy: 'Modifié par', turn: (n: number) => `tour ${n}`, seeInThread: '· voir dans le fil',
      diff: 'Différences',
      gap: (n: number, a: number, b: number) => plural(n, `⋯ ${n} ligne non modifiée (ligne ${a})`, `⋯ ${n} lignes non modifiées (lignes ${a}–${b})`),
      unfold: (n: number) => plural(n, `Afficher ${n} ligne inchangée`, `Afficher ${n} lignes inchangées`),
      cut: 'Diff limité aux 80 premières lignes.', noDiff: 'Ce fichier n’a pas de différence enregistrée.',
      noTouchDiff: 'Pas de différence enregistrée pour cette action.',
      // Said to a screen reader in place of a line's + or −.
      signs: { add: 'ajouté', del: 'supprimé' }
    },
    pane: {
      label: 'Volet de lecture', tabs: 'Documents ouverts', closeTab: (l: string) => `Fermer ${l}`,
      grow: 'Agrandir', shrink: 'Réduire', growTitle: 'Agrandir le volet (65 %)', shrinkTitle: 'Réduire le volet (50 %)',
      close: 'Fermer', closeTitle: 'Fermer le volet (Échap)', closeShort: 'Fermer (Échap)',
      resize: 'Redimensionner le volet', allChanges: 'Toutes les modifications',
      diffTitle: (f: string) => `Modification · ${f}`, diffLabel: (f: string) => `± ${f}`,
      reading: 'Lecture du document…',
      errors: {
        not_found: 'Document introuvable.', too_large: 'Document trop volumineux (1 Mo au plus).',
        offline: 'La machine est hors ligne : le document ne peut pas être lu.', timeout: 'Le document n’est pas arrivé à temps.',
        other: 'Le document n’a pas pu être lu.'
      } as Record<'not_found' | 'too_large' | 'offline' | 'timeout' | 'other', string>
    },
    terminal: {
      title: 'Terminal', empty: 'Aucune sortie reçue pour l’instant.',
      phoneHolds: (device: string, n: string) => `${device} au clavier : il tape dans le terminal de ${n}.`, takeBack: 'Reprendre la main',
      openFailed: (n: string) => `Le terminal de ${n} n’a pas pu s’ouvrir.`,
      agentTab: (n: string) => `${n} · agent`, shellTab: (n: number, dir: string) => `${n === 1 ? 'Shell' : `Shell ${n}`} · ${dir}`,
      addShell: 'Nouveau shell', closeTab: (label: string) => `Fermer ${label}`,
      local: 'wsl', remote: (host: string) => `ssh · ${host}`,
      external: 'Ouvrir dans un terminal externe',
      attached: 'Attaché', attachedSsh: 'Attaché par SSH', reconnecting: 'Reconnexion…', readOnly: 'Lecture seule', offline: 'Hors ligne', preview: 'Aperçu · lecture seule',
      connecting: 'Connexion…', shell: 'Shell',
      tmuxTarget: (session: string, host?: string) => (host ? `ssh ${host} · tmux · ${session}` : `tmux · ${session}`),
      shellTarget: (host?: string, shell?: string) => `${host ? `ssh ${host}` : 'wsl'}${shell ? ` · ${shell}` : ''}`,
      detached: (name: string, s: number, attempt: number) => `L’écran de ${name} s’est détaché. Nouvelle tentative dans ${s} s (essai ${attempt}).`,
      shellEndedNoCode: 'Shell terminé',
      noTmux: 'aucune session tmux',
      lost: (host: string, s: number, attempt: number, name: string) => `Connexion à ${host} perdue. Nouvelle tentative dans ${s} s (essai ${attempt}). ${name} continue de travailler sur le serveur.`,
      reconnect: 'Reconnecter',
      offlineBanner: (host: string, time?: string) => (time ? `${host} ne répond plus depuis ${time}. Dernière sortie conservée ; rien ne peut être tapé.` : `${host} ne répond plus. Dernière sortie conservée ; rien ne peut être tapé.`),
      retry: 'Réessayer',
      subagent: (h: string, p: string) => `${h} est un sous-agent de ${p} et n’a pas de terminal à lui : voici l’écran de ${p}, en lecture seule.`,
      goParent: (p: string) => `Aller à ${p}`,
      outside: (n: string) => `${n} a été lancée hors de Ledge : voici ses dernières lignes, en lecture seule.`,
      ended: (n: string) => `${n} est terminée : voici ses dernières lignes, en lecture seule.`,
      shellIntro: (n: string, dir: string) => `Shell ouvert dans le dossier de ${n} : ${dir}`,
      shellIntroSsh: (host: string, n: string, dir: string) => `Shell sur ${host}, dans le dossier de ${n} : ${dir}`,
      shellEnded: (code: number | null) => `Shell terminé (code ${code})`, shellLost: 'Shell terminé : connexion perdue',
      reopen: 'Rouvrir', shellUnavailable: 'Ce dossier ne peut pas être ouvert dans un shell.',
      noAgentScreen: 'Pas d’écran d’agent', openShell: 'Ouvrir un shell',
      nativeTitle: (n: string) => `Ledge pilote ${n} directement : il n’a pas d’écran d’agent.`,
      nativeBody: 'Son travail se lit dans le fil. Vous pouvez ouvrir un shell dans son dossier, dans le panneau du bas.',
      toTerminal: (k: string) => `Donner le clavier au terminal · Ctrl ${k}`, toThread: (k: string) => `Le clavier va au terminal · revenir au fil : Ctrl ${k}`
    },
    pending: {
      writeOwn: 'Écrire ma propre réponse', writeOwnHint: 'Dans le champ ci-dessous, puis Entrée',
      ask: { send: 'Envoyer les réponses', decline: 'Décliner', other: (q: string) => `Autre réponse à « ${q} »`, otherPlaceholder: 'Autre réponse…' },
      regions: { approval: 'Autorisation demandée', plan: 'Plan à approuver', question: 'Question de l’agent' } as Record<'approval' | 'plan' | 'question', string>,
      command: (n: string) => `${n} veut exécuter une commande`, edit: (n: string) => `${n} veut modifier un fichier`, approval: (n: string) => `${n} veut votre accord`,
      question: (n: string) => `${n} vous pose une question`, plan: (n: string, title: string) => `${n} propose un plan · ${title}`, planBadge: 'Plan à approuver',
      allow: 'Autoriser', deny: 'Refuser', always: 'Toujours autoriser pour cette session', alwaysProject: 'Toujours autoriser dans ce projet',
      approvePlan: 'Approuver le plan', keepPlanning: 'Continuer à planifier', approveAuto: 'Approuver en mode automatique',
      // « Oui, et passer en mode auto » d'un dialogue de Claude (docs/mockups/ledge-claude-auto-mode.md, validée le 2026-12-21) :
      // le bouton, son infobulle, et la ligne toujours visible sous les boutons.
      toAuto: {
        button: 'Autoriser et passer en mode auto',
        title: (n: string) => `Autorise cette demande et passe toute la session de ${n} en mode auto : Claude Code décidera seul des demandes suivantes, commandes comprises. Ledge ne vous les présentera plus.`,
        note: (n: string) => `Mode auto : Claude Code décidera seul des prochaines demandes de ${n}, commandes comprises. Ledge ne vous les présentera plus.`
      },
      // What « always » really grants, in the button's title (adapters/claude.ts, codex.ts: the option each one picks).
      alwaysScope: {
        project: 'Claude Code enregistre la règle dans les réglages du projet : elle vaut aussi pour ses prochaines sessions dans ce projet.',
        edits: 'Claude Code passe en acceptation automatique des modifications pour toute la session : chaque modification suivante sera acceptée sans vous être demandée.',
        session: 'L’agent ne redemande plus pour cette commande ou ces fichiers jusqu’à la fin de la session.',
        plan: 'Claude Code passe en mode auto, qui répond seul aux demandes suivantes, commandes comprises. Sur les versions sans mode auto (avant 2.1), il accepte les modifications automatiquement.'
      } as Record<'project' | 'edits' | 'session' | 'plan', string>,
      relay: (p: string) => `C’est ${p} qui transmet cette décision.`, relayAnswer: (p: string) => `${p} relaiera votre réponse.`,
      // Le formulaire ou le lien d'un serveur MCP (docs/mockups/ledge-claude-mcp-forms.html, validée le 2026-12-20) : le terminal y répond.
      mcp: {
        form: (n: string, server: string) => `${n} attend votre réponse à ${server}`, url: (n: string, server: string) => `${n} : ${server} vous demande d’ouvrir une page`,
        inTerminal: 'Ce formulaire se remplit dans le terminal.', openTerminal: 'Ouvrir le terminal', openPage: 'Ouvrir la page'
      },
      // Une demande d'agy que Ledge n'a pas lue en entier (docs/mockups/ledge-agy-waiting.html, validée le 2026-12-27) : le terminal y répond.
      terminal: {
        says: 'agy annonce', open: 'Ouvrir le terminal', hidden: (n: number) => `⋯ ${n} ${n === 1 ? 'ligne cachée' : 'lignes cachées'}`,
        permission: 'Ledge n’a pas pu lire toute la demande. Répondez dans le terminal.',
        question: 'Ledge n’a pas pu lire les réponses proposées. Répondez dans le terminal.',
        unsaid: 'Ledge n’a pas pu lire la question. Répondez dans le terminal.',
        cut: (n: number) => `agy cache ${n} ${n === 1 ? 'ligne' : 'lignes'} de cette commande. Lisez-la en entier dans le terminal avant de l’autoriser.`,
        hide: 'Masquer cette alerte', hideTitle: 'agy signale parfois une attente à tort. Si son terminal ne demande rien, masquez cette alerte : la prochaine s’affichera.'
      },
      revise: 'Écrivez ce qu’il faut revoir, puis Entrée.', reviseKey: 'Écrivez ce qu’il faut revoir, puis Entrée : le plan repart en préparation.'
    },
    // « Rattacher à Ledge » (docs/mockups/ledge-rattacher.html, validée par Guillaume le 2026-12-01) : une session lancée hors de Ledge passe sous Ledge.
    adopt: {
      action: 'Rattacher à Ledge', readOnly: 'Lancée hors de Ledge, lecture seule.',
      hintPane: 'Rattachez-la pour lui répondre d’ici : Ledge la prend en main dans son volet tmux, sans l’arrêter.',
      hintResume: 'Rattachez-la pour lui répondre d’ici : à sa prochaine pause, Ledge l’arrête puis la reprend sur la même conversation, dans un nouvel onglet. Son terminal actuel revient au shell.',
      hintEnded: 'Elle est arrêtée : rattachez-la pour la reprendre dans Ledge, sur la même conversation, dans un nouvel onglet.',
      attaching: 'Rattachement…',
      waiting: (n: string) => `En attente d’une pause de ${n}.`, waitingBody: 'Elle finit son tour ; rien n’est interrompu.',
      pendingDropped: (n: string) => `${n} attend une réponse dans son terminal : rattachée, elle est arrêtée tout de suite. La demande en attente sera abandonnée : dites-lui de continuer après la reprise.`,
      stopping: (n: string) => `Arrêt de ${n} dans son terminal…`, stoppingBody: 'Sa conversation est enregistrée ; il est trop tard pour annuler.',
      resuming: (n: string) => `Reprise de ${n} dans Ledge…`, resumingBody: 'Même conversation, dans le tmux de Ledge.',
      steps: ['Pause', 'Arrêt', 'Reprise dans Ledge'] as readonly string[],
      cancel: 'Annuler', retry: 'Réessayer', resumeHere: 'Reprendre dans Ledge', copy: 'Copier la commande', copied: 'Commande copiée',
      cancelled: (n: string) => `Rattachement de ${n} annulé : rien n’a changé.`,
      donePane: (n: string) => `${n} est rattachée à Ledge.`, doneResume: (n: string) => `${n} est rattachée à Ledge : son terminal s’ouvre dans un nouvel onglet.`,
      markPane: 'Rattachée à Ledge · dans son volet tmux', markResume: 'Rattachée à Ledge · même conversation',
      gone: (n: string) => `${n} s’est arrêtée et sa conversation ne peut pas être reprise.`, goneBody: 'Son fil reste lisible ici, en lecture seule.',
      notLocated: (n: string) => `Ledge ne sait pas où tourne ${n}.`, notLocatedBody: 'Elle a été lancée avant la mise à jour de Ledge, ou par l’app Codex : répondez dans son terminal.',
      noConversation: (n: string) => `Ledge ne trouve pas la conversation de ${n}.`, noConversationBody: 'Sans elle, impossible de la reprendre ailleurs : répondez dans son terminal.',
      busy: (n: string) => `Un rattachement de ${n} est déjà en cours.`, unsupported: 'Rattachement possible pour Claude Code et Codex seulement.',
      stopFailed: (n: string) => `${n} ne s’est pas arrêtée.`, stopFailedBody: 'Elle tourne toujours dans son terminal ; rien n’a changé.',
      resumeFailed: (n: string, why: string) => `${n} est arrêtée, mais sa reprise dans Ledge a échoué : ${why}.`,
      resumeFailedBody: 'La session est terminée, sa conversation intacte : reprenez-la dans Ledge, ou à la main :',
      paneNotFound: (n: string) => `Le volet tmux de ${n} est introuvable.`, paneNotFoundBody: (n: string) => `Il a été fermé, ou son serveur tmux ne répond plus ; ${n} reste en lecture seule.`
    },
    reply: {
      label: 'Répondre à l’agent', send: 'Envoyer', denyWith: 'Refuser avec ce message',
      placeholder: {
        plan: 'Ce qu’il faut revoir dans le plan… (Entrée : continuer à planifier)', approval: 'Ou refusez en expliquant quoi faire autrement…',
        queued: (n: string) => `Pour ${n}, après ce tour…`, question: (n: string) => `Ou répondez librement à ${n}…`, done: (n: string) => `Relancer ${n} avec une nouvelle consigne…`, idle: (n: string) => `Répondre à ${n}…`
      },
      denyHint: 'Entrée refuse avec ce message', planHint: 'Entrée renvoie le plan en préparation', write: 'écrire',
      offline: (m: string) => `${m} est hors ligne.`, offlineBody: ' Le fil est figé à la dernière activité connue ; vous pourrez répondre à la reconnexion.', seeMachine: 'Voir la machine',
      viaParent: (n: string, p: string) => `Les réponses à ${n} passent par ${p}, qui l’a lancé.`, openParent: (p: string) => `Ouvrir ${p}`,
      readOnly: 'Session démarrée sans Ledge : lecture seule.', optionsOnly: 'Choisissez une des réponses proposées (1–9).',
      askCard: 'Répondez depuis la carte ci-dessus.', inTerminal: 'Répondez dans le terminal.',
      afterTurn: 'Entrée : après ce tour', queue: 'Envoyer après ce tour', steer: 'Réorienter maintenant', steerTitle: 'Dévie le tour en cours au lieu d’attendre sa fin',
      interrupt: 'Interrompre', interruptTitle: 'Arrête le travail en cours ; la session et sa conversation restent',
      stop: (n: string) => `Arrêter ${n}`, stopTitle: 'Arrête le travail en cours et remet les consignes en attente dans le champ ; la session et sa conversation restent',
      stopKey: 'arrêter', escKey: 'Échap', stopping: 'Arrêt demandé…', stopped: (n: string) => `Vous avez interrompu ${n}.`, whenQueued: 'après ce tour', whenNow: 'maintenant',
      queueLabel: 'Consignes en attente', queued: (n: number) => `En attente (${n})`, queueSteer: 'réorienter', queueAfter: 'après ce tour', restore: 'Interrompre et récupérer', restoreTitle: 'Arrête le travail et remet les consignes en attente dans le champ',
      queueTitle: (n: number) => plural(n, `${n} message en attente`, `${n} messages en attente`), queueOrder: 'partent dans l’ordre', queueNow: 'maintenant', queueLater: 'après le tour', queueTakeBack: 'Arrêter et reprendre',
      // La rangée du bas du champ (#41, #39), validée par jde le 2026-11-27.
      asideWait: (n: string) => `${n} répond en aparté : vous pourrez envoyer après sa réponse.`,
      interruptName: (n: string) => `Interrompre ${n}`, askAside: 'Demander en aparté', btwNote: (n: string) => `En aparté : ${n} répond sans s’interrompre, hors du fil`,
      // Le mode shell (docs/mockups/ledge-shell-mode.html), validé par l’utilisateur le 2026-12-17.
      runShell: 'Lancer la commande', shellNote: (n: string) => `Commande shell : ${n} la lance telle quelle, sans le modèle ; le résultat rejoint son contexte`,
      // La dictée locale dans le champ (docs/mockups/voice-dictation, planche 5), validée par le propriétaire le 2026-12-21.
      dictate: 'Dicter', dictateHold: 'Dicter · maintenir', dictateKeys: { Space: 'Espace' } as Record<string, string>,
      dictateClick: 'Cliquez pour finir ·', dictateMissing: 'Modèle absent', dictateMissingLink: 'le télécharger dans Réglages', dictateStop: 'Arrêter la dictée', dictateRelease: 'Relâchez pour finir ·', dictateEsc: 'Échap', dictateCancels: 'annule',
      dictatePreparing: (n: number) => `Dictée : préparation du modèle, ${n} %`, dictatePreparingLabel: (n: number) => `Dictée : préparation, ${n} %`,
      dictateOff: 'Dictée désactivée', dictateOffLink: 'l’activer dans Réglages',
      dictateBlocked: 'Windows ne laisse pas les applications de bureau utiliser le micro.', dictateOpenWindows: 'Ouvrir les réglages de Windows',
      dictateNoDevice: { text: 'Aucun micro trouvé. Branchez-en un ou choisissez-en un dans ', where: 'Réglages › Dictée', end: '.' },
      dictateEngine: { text: 'La dictée a échoué : le modèle ne répond pas. Si cela se répète, supprimez-le et téléchargez-le de nouveau dans ', where: 'Réglages › Dictée', end: '.' },
      dictateModelMissing: { text: 'Le modèle de dictée est introuvable. Téléchargez-le de nouveau dans ', where: 'Réglages › Dictée', end: '.' },
      noNote: 'Cet agent ne prend pas de message avec un refus : refusez avec N.', tooLong: (max: number) => `Une note tient en ${max} caractères au plus.`
    },
    slash: {
      label: (tool: string) => `Commandes de ${tool}`, count: (n: number) => plural(n, `${n} commande`, `${n} commandes`),
      loading: 'lecture des commandes…', choose: 'choisir', complete: 'compléter', close: 'fermer',
      unavailable: 'Liste des commandes indisponible.', unavailableBody: (n: string) => ` Vous pouvez quand même taper la commande : Ledge l’enverra telle quelle à ${n}.`,
      none: (q: string, n: string) => `Aucune commande « ${q} ». Entrée l’envoie comme un message à ${n}.`,
      sends: (n: string) => `envoie la commande à ${n}`,
      source: { builtin: 'Intégrée', project: 'Projet', user: 'Perso', plugin: 'Plugin', extension: 'Extension' },
      blocked: { panel: 'Ouvre un panneau du terminal : à faire dans le terminal', close: 'Terminerait la session : utilisez « Fermer la session »' },
      bare: (c: string) => `Sans argument, /${c} ouvre un panneau du terminal : donnez-lui un argument.`
    },
    model: {
      label: 'Modèle et effort', apply: 'Appliquer', schedule: 'Programmer', cancel: 'Annuler', nextTurn: 'au prochain tour',
      applyHint: (n: string) => `${n} redémarre sur la même conversation et garde son contexte.`,
      scheduleHint: (n: string) => `${n} travaille : le changement s’appliquera à la fin de ce tour.`,
      refused: (m: string) => `Changement de modèle refusé : ${m}`
    },
    // Le mode de l'agent dans le pied du champ (issue #64 lot 2, docs/mockups/ledge-decision-mode.md §2 et §5).
    mode: {
      name: { manual: 'Manuel', edits: 'Modifications auto', plan: 'Plan', auto: 'Auto', bypass: 'Sans contrôle', dontAsk: 'Sans demande' } as Record<'manual' | 'edits' | 'plan' | 'auto' | 'bypass' | 'dontAsk', string>,
      readOnly: (tool: string) => `Le mode de ${tool} se change dans son terminal.`,
      // Les deux modes que Ledge ne propose jamais : au survol, ce qu'ils font, avant la phrase de lecture seule (§2 bis).
      about: { bypass: 'Exécute tout sans rien demander : rien n’est vérifié.', dontAsk: 'Refuse tout ce qui n’est pas déjà autorisé, sans demander.' },
      line: { manual: 'Demande avant chaque écriture et chaque commande.', edits: 'Écrit les fichiers sans demander, demande avant les commandes.', plan: 'Lit et propose un plan. N’écrit rien avant votre accord.', auto: 'Décide seul, ne demande presque plus rien.' } as Record<'manual' | 'edits' | 'plan' | 'auto', string>,
      chipTitle: (name: string) => `Mode de ${name} : cliquez pour le changer`,
      listLabel: 'Mode de l’agent',
      changed: (mode: string) => `Mode passé à ${mode}`,
      inTerminal: 'dans le terminal',
      confirmTitle: (name: string) => `Passer ${name} en mode auto ?`,
      confirmBody: (name: string) => `Claude Code décidera seul des prochaines demandes de ${name}, commandes comprises. Ledge ne vous les présentera plus.`,
      confirm: 'Passer en mode auto', cancel: 'Annuler',
      failed: (name: string, mode: string) => `Le mode de ${name} n’a pas changé : son terminal affiche toujours ${mode}.`,
      // Un changement arrêté en route (complément du 2026-12-21, textes à confirmer par Guillaume).
      stopped: (name: string, mode: string) => `Le mode de ${name} s’est arrêté sur ${mode}.`,
      stoppedAsking: (name: string, mode: string) => `Le mode de ${name} s’est arrêté sur ${mode} : ${name} vous demande quelque chose.`,
      unchangedAsking: (name: string) => `Le mode de ${name} n’a pas changé : ${name} vous demande quelque chose.`
    },
    thread: {
      label: 'Fil de la session',
      you: 'Vous', fromParent: (n: string) => `Consigne de ${n}`,
      // Text pasted in a prompt, drawn as a block of its own (docs/mockups/ledge-pasted-text.md §4).
      pasted: {
        label: (n: number) => `Collé · ${n} ${plural(n, 'ligne', 'lignes')}`,
        aria: (n: number) => `Texte collé, ${n} ${plural(n, 'ligne', 'lignes')}`,
        /** A prompt that is only a blank paste (§5 bis). */
        empty: 'Collé · vide', ariaEmpty: 'Texte collé, vide',
        /** A paste whose end never came, cut before any line: its length unknown, as on the phone. */
        labelCut: 'Collé', ariaCut: 'Texte collé',
        showAll: 'Tout afficher', fold: 'Replier'
      },
      exchange: (at: string) => `Échange de ${at}`,
      actions: (n: number) => plural(n, `${n} action`, `${n} actions`),
      kinds: {
        read: (n: number) => plural(n, `${n} lecture`, `${n} lectures`), search: (n: number) => plural(n, `${n} recherche`, `${n} recherches`),
        command: (n: number) => plural(n, `${n} commande`, `${n} commandes`), edit: (n: number) => plural(n, `${n} modification`, `${n} modifications`)
      } as Record<ToolKind, (n: number) => string>,
      files: (n: number) => plural(n, `· ${n} fichier modifié`, `· ${n} fichiers modifiés`),
      failed: (n: number) => plural(n, `· ${n} échec`, `· ${n} échecs`),
      cut: (n: number) => plural(n, `· ${n} interrompue`, `· ${n} interrompues`),
      running: 'en cours · ', interrupted: 'interrompu', liveAction: 'Action en cours',
      marks: { running: 'En cours', success: 'Réussi', failed: 'Échec', unknown: 'Interrompu' } as Record<ToolStatus, string>,
      verbs: { create: 'Création', delete: 'Suppression', read: 'Lecture', search: 'Recherche', command: 'Commande', edit: 'Modification' } as Record<Verb, string>,
      // `unknown` : seul un historique écrit avant le lot 6b le porte (un Decided sans décision ne marque plus de permission).
      decided: { accept: 'Autorisé', always: 'Toujours autorisé', deny: 'Refusé', unknown: 'Répondu dans le terminal', denyByClose: 'Refusé par la fermeture', toAuto: 'Autorisé · mode auto' } as Record<'accept' | 'always' | 'deny' | 'unknown' | 'denyByClose' | 'toAuto', string>,
      // La carte d'une décision dans le fil (issue #64, docs/mockups/ledge-decision-mode.md §1 et §5).
      card: {
        what: { command: 'une commande', edit: 'une modification', action: 'une action' },
        fromPc: 'depuis ce PC', fromDevice: (name: string) => `depuis ${name}`,
        showAll: 'Tout voir', fold: 'Replier', result: 'Voir le résultat →',
        scope: {
          once: 'Une fois', project: 'Dans ce projet : aussi pour ses prochaines sessions',
          edits: (n: string) => `Pour cette session : ${n} ne redemandera pas pour les modifications`,
          session: (n: string) => `Pour cette session : ${n} ne redemandera pas`,
          auto: (n: string) => `Toute la session de ${n} est passée en mode auto`
        },
        note: (n: string) => `Votre note, lue par ${n}`
      },
      // Un appel que le mode auto de Claude Code a refusé (docs/mockups/ledge-claude-mcp-forms.html, 3).
      autoDenied: { title: 'Le mode auto a refusé', reason: (r: string) => `Raison : ${r}.`, after: 'Claude continue sans : il vous le dira dans sa réponse.' },
      questionByClose: 'Refusée par la fermeture',
      captureDropped: 'Capture trop lourde pour Ledge',
      seeChange: 'Voir la modification', seeChangeShort: 'Voir',
      read: 'Lire',
      unread: 'Nouveau depuis votre dernière visite', latest: 'Aller au dernier message',
      lost: (m: string) => `Connexion perdue avec ${m}`,
      lostBody: 'Le fil est figé : ce qui suit est le dernier état connu, l’activité actuelle n’est pas connue.',
      frozenEnd: (s: string) => `Plus aucune nouvelle depuis la perte de connexion · ${s}`, ended: (at: string, s: string) => `Session terminée à ${at} · ${s}`,
      // The rail (issue #34, maquette B): a folded exchange or run, the end of an exchange, a subagent's card, the waiting row,
      // the Story / Objectif markers and the task card.
      endOf: 'Fin de l’échange',
      // Le fil « Cowork » (#41) : textes de la maquette et de son complément, validés par jde le 2026-11-27.
      work: 'Travail',
      side: { label: 'Résumé de la session', progress: 'Progression', files: 'Fichiers modifiés', helpers: 'Sous-agents' },
      // #54, le fil de l'opérateur : la carte « Missions » (docs/mockups/ledge-operator-rigs-panel.html, version C ; « Échanges » retiré, #65).
      missions: {
        title: 'Missions',
        state: { pending: 'en attente', 'in-progress': 'en cours' } as Record<string, string>,
        since: (at: string) => `depuis ${at}`,
        waits: (title: string, holder: string) => `attend ${title} de ${holder}`,
        working: 'au travail',
        closed: (n: number) => `${n} ${n > 1 ? 'lignes fermées' : 'ligne fermée'}`
      },
      // #54 : les textes absents de la maquette (state/pr/q54-texts.md), validés par l'utilisateur le 2026-11-27 (« AA Oui »).
      q54: {
        blocked: 'bloquée',
        openrig: { stopped: 'OpenRig est arrêté.', absent: 'OpenRig n’est pas installé.', unreachable: 'OpenRig ne répond pas.' } as Record<string, string>,
        noOperator: 'L’opérateur du kernel ne tourne pas : les missions ne sont pas connues.',
        noMission: 'Aucune mission en cours.',
        partial: 'Liste peut-être incomplète : OpenRig n’a pas répondu à la dernière lecture.',
        missionPartial: 'Lecture incomplète : des lignes manquent peut-être.',
        waitsUnreadable: 'attend une ligne illisible',
        waitsExternal: (text: string) => `attend ${text}`
      },
      thinks: (n: string) => `${n} réfléchit…`,
      shell: {
        tag: 'shell', running: 'En cours…', none: 'Aucune sortie', fold: 'Replier',
        above: (n: number) => plural(n, `${n} ligne au-dessus`, `${n} lignes au-dessus`), code: (n: number) => `code ${n}`
      },
      aside: {
        tag: 'btw', head: (n: string) => `En aparté · hors du fil, ${n} continue son travail`, close: 'Fermer l’aparté',
        asking: (n: string) => `${n} répond en aparté…`,
        // Échec par cause, réponse coupée, déconnexion : proposés par design-ux, validés par jde le 2026-11-27 (revue de #41).
        failed: {
          unreadable: (n: string) => `Ledge n’a pas pu lire la réponse : elle est dans le terminal de ${n}.`,
          timeout: (n: string) => `La réponse a pris trop de temps : elle est peut-être incomplète, dans le terminal de ${n}.`,
          not_empty: (n: string) => `Un texte non envoyé attend dans le terminal de ${n} : l’aparté n’a pas été posé. Envoyez ou effacez ce texte, puis redemandez.`,
          busy: (n: string) => `${n} ne peut pas prendre d’aparté pour l’instant : redemandez dans un moment.`,
          no_panel: (n: string) => `${n} n’a pas ouvert l’aparté : rien n’a été répondu. Ce Claude Code ne connaît peut-être pas /btw.`,
          interrupted: (n: string) => `L’aparté a été coupé avant la réponse, par une demande ou un arrêt de ${n}.`,
          invalid: (_n: string) => 'L’aparté n’a pas abouti.',
          unsupported: (_n: string) => 'L’aparté n’a pas abouti : Ledge ne peut pas écrire /btw dans cette session.',
          read_only: (_n: string) => 'L’aparté n’a pas abouti : Ledge ne peut pas écrire /btw dans cette session.'
        } as Record<'unreadable' | 'timeout' | 'not_empty' | 'busy' | 'no_panel' | 'interrupted' | 'invalid' | 'unsupported' | 'read_only', (n: string) => string>,
        truncated: (n: string) => `Réponse coupée : la suite est dans le terminal de ${n}.`,
        offline: (m: string, n: string) => `La connexion avec ${m} s’est coupée avant la réponse : regardez le terminal de ${n} à la reconnexion.`,
        seeTerminal: 'Voir la vue Terminal'
      },
      endFailed: (n: number, recovered: boolean) => plural(n, `${n} échec`, `${n} échecs`) + (recovered ? plural(n, ' rattrapé', ' rattrapés') : ''),
      subagent: 'sous-agent', openThread: (n: string) => `Ouvrir le fil ${deName(n)}`,
      launched: (n: number) => plural(n, 'Sous-agent lancé', 'Sous-agents lancés'),
      tally: {
        done: (n: number) => plural(n, `${n} terminé`, `${n} terminés`), working: (n: number) => `${n} en cours`, error: (n: number) => `${n} en échec`
      } as Record<'done' | 'working' | 'error', (n: number) => string>,
      quote: (s: string) => `« ${s} »`,
      waits: {
        permission: (n: string) => `${n} attend votre accord pour une commande.`, question: (n: string) => `${n} attend votre réponse à une question.`,
        plan: (n: string) => `${n} attend votre accord sur son plan.`, diff: (n: string) => `${n} attend votre accord sur une modification.`
      } as Record<'permission' | 'question' | 'plan' | 'diff', (n: string) => string>,
      waitsUnread: (n: string) => `${n} attend votre accord.`,
      resumes: 'Le fil reprend après votre réponse.',
      // La ligne d'attente : l'agent travaille sans action en cours. D'abord ce que montre le fil, puis la banque, puis le temps.
      working: {
        label: 'L’agent travaille',
        prompt: { you: 'Lit votre message…', parent: 'Lit sa consigne…' } as Record<'you' | 'parent', string>,
        received: (n: string) => `Lit le message de ${n}…`,
        // [avant, après] la cible de l'action, en code.
        tool: { read: ['Vient de lire ', '…'], search: ['Parcourt les résultats de ', '…'], command: ['Regarde le résultat de ', '…'], edit: ['Relit sa modification de ', '…'] } as Record<ToolKind, readonly [string, string]>,
        failed: ['Regarde pourquoi ', ' a échoué…'] as readonly [string, string],
        helper: (n: string) => `Reprend le rapport ${/^[aeiouyhéèêàâîôû]/i.test(n) ? `d’${n}` : `de ${n}`}…`,
        decision: 'Reprend après votre réponse…', said: 'Enchaîne…',
        bank: ['Tourne sept fois sa langue…', 'Consulte ses notes…', 'Tire sur un fil…', 'Pèse le pour et le contre…', 'Gratte le papier…', 'Fait chauffer les neurones…', 'Cherche le mot juste…', 'Relit une dernière fois…'] as readonly string[],
        long: 'Prend son temps, ça cogite…'
      },
      planDecided: {
        accept: 'Vous avez approuvé le plan', always: 'Vous avez approuvé le plan en mode automatique', deny: 'Vous avez renvoyé le plan à revoir', unknown: 'Plan répondu dans le terminal'
      } as Record<'accept' | 'always' | 'deny' | 'unknown', string>,
      objective: 'Objectif de la session', notedBy: (n: string) => `· noté par ${n}`,
      tags: { story: 'Story', objectif: 'Objectif' },
      tagValues: { 'hors-story': 'Hors story', analyse: 'Analyse', correction: 'Correction', implementation: 'Implémentation' } as Record<string, string>,
      task: {
        kicker: 'Tâche', statuses: { killed: 'Arrêtée', completed: 'Terminée', failed: 'En échec', other: 'Notifiée' } as Record<'killed' | 'completed' | 'failed' | 'other', string>,
        agent: 'L’agent', command: 'La commande',
        agentDid: { killed: 'a été arrêté. Il peut reprendre si vous lui écrivez.', completed: 'a terminé en arrière-plan.', failed: 'a échoué en arrière-plan.', other: 's’est arrêté.' } as Record<'killed' | 'completed' | 'failed' | 'other', string>,
        commandDid: { killed: 'a été arrêtée.', completed: 's’est terminée en arrière-plan.', failed: 'a échoué en arrière-plan.', other: 's’est arrêtée.' } as Record<'killed' | 'completed' | 'failed' | 'other', string>,
        code: (c: string) => `code ${c}`, raw: 'Notification brute'
      },
      loading: 'Chargement du fil…', empty: 'Rien dans le fil pour l’instant.', notLoaded: 'Le fil n’a pas été chargé avant la perte de connexion.'
    },
    /** OpenRig's messages in a seat's thread (docs/mockups/ledge-openrig-messages.html, validated 2026-11-02). */
    rig: {
      from: 'De', to: 'À', replyTo: (n: string) => `Répondre à ${n}`, seeTheirs: 'voir son fil', delivered: 'remis',
      raw: 'Message brut', rawMany: (k: number) => `${k} messages collés ensemble · brut`, command: 'Commande', deliveries: (k: number) => `${k} envois bruts`,
      twice: (k: number) => `reçu ${k} fois`, unreadable: 'Message OpenRig illisible · affiché tel quel',
      rowIn: (n: string) => `Ligne confiée par ${n}`, rowOut: (n: string) => `Ligne passée à ${n}`,
      state: { pending: 'en attente', taken: 'prise', passed: (n: string) => `passée à ${n}`, blocked: 'bloquée', done: 'terminée', unknown: 'état non suivi', notHanded: 'non transmise' },
      refusedBy: (why: string) => `OpenRig : ${why}`, refusedPlain: 'non transmise par OpenRig',
      heldBy: 'Tenue par', rowFrom: 'De', rowTo: 'Pour',
      log: { handed: (t: string) => `confiée ${t}`, passed: (t: string) => `passée ${t}`, taken: (t: string) => `prise ${t}`, done: (t: string) => `terminée ${t}`, notTaken: 'pas encore prise' },
      waitingOn: (id: string) => `attend la ligne ${id}`, notTracked: (t: string) => `confiée ${t} · Ledge ne relit pas cette ligne`, notTrackedOut: (t: string) => `passée ${t} · Ledge ne relit pas cette ligne`,
      kicker: 'OpenRig', automatic: 'OpenRig · automatique',
      unblocked: (id: string) => `Blocage levé : la ligne ${id} est de nouveau à faire`, unblockedSub: (id: string) => `Elle attendait la ligne ${id}, qui est close.`,
      stalled: (id: string, d: string) => `Ligne ${id} prise il y a ${d}, sans suite`, fromDaemon: 'Relance du daemon, pas d’un siège.',
      folded: (k: number) => `${k} avis OpenRig`,
      about: (s: string) => `À propos de : « ${s} »`
    },
    message: {
      sent: 'Message envoyé', received: 'Message reçu',
      readBy: (n: string) => `Lu par ${n}`, delivered: 'Remis, pas encore lu', sending: 'Envoi…',
      /** A message to another machine's session (#81): « lu » does not cross machines, its status stops at « Remis ». */
      deliveredRemote: 'Remis', failed: 'Non remis',
      /** A send to another machine kept in this daemon's outbox while that machine cannot be reached (#81), and its tooltip. */
      held: (m: string) => `En attente : ${m} n’est pas joignable`,
      heldTip: (m: string) => `Gardé par Ledge, envoyé dès que ${m} répond. Jeté au bout de 7 jours.`,
      conversation: (n: string, k: number) => `Échange avec ${n} · ${k} messages`, fold: 'Replier', unfold: 'Déplier',
      readAll: 'Lire tout le message', showLess: 'Réduire', seeIn: (n: string) => `Voir dans le fil de ${n}`,
      /** A session on another machine (#81): the address to type, as the tooltip of « Nova (PC) ». */
      address: (a: string) => `Adresse : ${a}`,
      to: 'À', from: 'De', seeTheirs: 'voir son fil', seen: 'lu'
    },
    /** The « Conversation » tab: the exchange between this agent and one other, merged from both threads, in the side pane. */
    /** The « Navigateur » tab: the captures the thread's tool rows hold. */
    browser: {
      tab: 'Navigateur', pill: (n: number) => `Navigateur, ${plural(n, '1 capture', `${n} captures`)}`,
      compare: 'Comparer', compareOn: 'Comparaison · Quitter', pick: 'Choisis les deux captures à comparer',
      enlarge: 'Agrandir', inThread: 'dans le fil',
      count: (n: number, x: number) => `${plural(n, `${n} capture`, `${n} captures`)} · ${plural(x, `${x} échange`, `${x} échanges`)}`,
      none: 'Plus aucune capture dans le fil',
      /* The agent's browser, live (docs/mockups/ledge-browser-live.html, view 6 · Limites, textes). */
      pillLive: 'Navigateur · direct', pillClosed: 'Navigateur · fermé', pillState: { live: 'direct', closed: 'fermé' },
      pillTitle: (n: string, state: 'live' | 'closed' | null, k: number) => `Navigateur ${deName(n)}${state === 'live' ? ', en direct' : state === 'closed' ? ', fermé' : ''}${k > 0 ? ` · ${plural(k, '1 capture', `${k} captures`)}` : ''}`,
      switchLabel: 'Contenu du navigateur', live: 'Direct', closed: 'Fermé', captures: 'Captures',
      driver: (n: string) => `${n} conduit · lecture seule`, readOnly: (n: string) => `Lecture seule : c’est ${n} qui conduit.`,
      fps: (k: number) => `${k} im/s`,
      closedAt: (t: string) => `Navigateur fermé à ${t}`,
      lastImage: (t: string) => `Dernière image · vue à ${t}`, lastUrl: 'dernière adresse',
      noImage: 'Aucune image prise de cet onglet.',
      openMine: 'Ouvrir dans mon navigateur',
      openHint: (n: string) => `Le bouton ouvre l’adresse dans votre navigateur ; il faut que le serveur de la maquette tourne encore. Si ${n} rouvre son navigateur, le direct revient ici.`,
      reopened: (n: string) => `${n} a rouvert son navigateur`,
      waiting: 'En attente de la première image…',
      off: 'Le direct n’est pas activé.',
      offBody: (n: string) => `Le navigateur ${deName(n)} ne laisse pas Ledge le regarder. Ledge peut ajouter une ligne à la config Playwright ; elle vaudra pour les sessions démarrées ensuite.`,
      enable: 'Activer le direct…',
      enableTitle: 'Activer le direct du navigateur des agents ?',
      enableBody: { lead: 'Ledge ajoute ', flag: '--remote-debugging-port=0', rest: ' à la config Playwright que charge Claude Code. Chaque navigateur d’agent ouvrira alors un port local (127.0.0.1) que Ledge regarde, sans cliquer ni taper, sauf quand vous prenez la main.' },
      enableRisk: 'Un programme de cette machine qui trouve ce port pourrait aussi piloter ce navigateur, comme pour les sièges OMP aujourd’hui. Vaut pour les sessions démarrées ensuite ; celles en cours gardent leurs captures.',
      cancel: 'Annuler', confirm: 'Activer', retry: 'Réessayer', working: 'En cours…',
      /* Taking the hand in the agent's page (docs/mockups/ledge-browser-take-control.html). */
      take: 'Prendre la main', takeTitle: 'Cliquer et taper vous-même dans cette page, par exemple pour vous connecter',
      youHave: 'Vous avez la main', giveBack: 'Rendre la main',
      handBand: { lead: (n: string) => `Vos clics et votre frappe vont à la page ${deName(n)}. Ledge ne garde pas ce que vous tapez. `, key: 'Maj Échap', rest: ' rend la main.' },
      agentToo: (n: string, what: string) => `${n} agit aussi sur cette page : ${what}. Vos actions peuvent se mélanger.`,
      handClosed: (n: string) => `Le navigateur ${deName(n)} s’est fermé : vous n’avez plus la main.`,
      tellTitle: (n: string) => `Main rendue. Prévenir ${n} ?`, tellText: 'C’est fait, je suis connecté.', tellLabel: (n: string) => `Message pour ${n}`,
      tellSkip: 'Sans message', tellSend: 'Envoyer',
      dialogAsks: (host: string) => `${host} demande`, dialogPage: 'Message de la page', dialogCancel: 'Annuler', dialogOk: 'OK',
      /* A page that asks before it is left (beforeunload) gives no message: Ledge's own (the owner's choice (a), 12-29). */
      dialogLeave: { body: 'Quitter cette page ? Ce que vous y avez saisi peut être perdu.', stay: 'Rester', leave: 'Quitter' },
      enabled: 'Direct activé pour les prochaines sessions.', enabledBody: 'Les sessions démarrées ensuite montreront leur navigateur en direct. Celle-ci garde ses captures.',
      refused: { not_configured: 'Claude Code ne charge aucune config Playwright : rien à modifier.', invalid_config: 'La config Playwright n’est pas lisible : Ledge n’y touche pas.', write_failed: 'Ledge n’a pas pu écrire la config.' },
      remote: 'Direct pas encore disponible pour une machine distante.',
      remoteBody: (n: string, m: string) => `${n} travaille sur ${m}. Ses captures restent visibles dans Captures.`,
      seeCaptures: 'Voir les captures',
      agentBrowser: 'Navigateur de l’agent', lastPage: (t: string) => `dernière page : ${t}`,
      using: (n: string, t: string) => `${n} utilise le navigateur · depuis ${t}`,
      tabsClosed: (t: string) => `Onglets fermés à ${t}`, seatStopped: (t: string) => `Siège arrêté à ${t}`,
      tabsClosedHint: (n: string) => `Le navigateur ${deName(n)} reste prêt, sans onglet. Le direct revient dès qu’un onglet se rouvre.`,
      stoppedHint: 'Le navigateur s’est arrêté avec le siège.',
      noAddress: 'La maquette injectée n’a pas d’adresse : pas de « Ouvrir dans mon navigateur ».',
      ago: (s: number) => (s < 60 ? `il y a ${s} s` : `il y a ${Math.floor(s / 60)} min`),
      /** The agent's last browser action, by the Playwright tool's short name (design-ux 15:26Z): the verb, then its object in « ». */
      verbs: {
        browser_click: 'Clique', browser_navigate: 'Ouvre', browser_navigate_back: 'Revient en arrière', browser_type: 'Tape', browser_fill_form: 'Remplit',
        browser_press_key: 'Appuie sur', browser_hover: 'Survole', browser_select_option: 'Choisit', browser_take_screenshot: 'Capture la page', browser_snapshot: 'Lit la page',
        browser_evaluate: 'Exécute un script', browser_run_code: 'Exécute un script', browser_wait_for: 'Attend', browser_tabs: 'Gère ses onglets', browser_close: 'Ferme le navigateur',
        browser_drag: 'Glisse', browser_file_upload: 'Envoie un fichier', browser_handle_dialog: 'Répond à une fenêtre', browser_resize: 'Redimensionne'
      } as Record<string, string>,
      waitTime: 'Attend', seconds: (n: number) => `${n} s`, selectIn: 'dans',
      fields: (n: number) => plural(n, '1 champ', `${n} champs`)
    },
    conversation: {
      follow: 'suivre la conversation',
      followTitle: (b: string) => `Suivre la conversation avec ${b} à côté du fil`,
      followBeside: 'Suivre à côté', openBeside: 'Ouvert à côté',
      tab: (b: string) => `Conversation · ${b}`,
      tabNew: (b: string, n: number) => `Conversation · ${b}, ${plural(n, '1 nouveau message', `${n} nouveaux messages`)}`,
      log: (a: string, b: string) => `Conversation entre ${a} et ${b}`,
      count: (n: number) => plural(n, '1 message', `${n} messages`),
      kicker: (from: string, to: string) => `Message ${deName(from)} à ${to}`,
      readBy: (who: string) => `Lu par ${who}`, deliveredTo: (who: string) => `Remis à ${who}, pas encore lu`,
      /** To another machine's session (#81): delivered, and nothing said about reading. */
      deliveredToRemote: (who: string) => `Remis à ${who}`,
      inThread: 'dans le fil', inThreadTitle: (a: string) => `Montrer dans le fil ${deName(a)}`,
      fresh: (n: number) => plural(n, '1 nouveau message', `${n} nouveaux messages`),
      oneSidedLead: 'Vue d’un seul côté',
      oneSided: (b: string, a: string) => `${b} n’est pas une session que Ledge suit sur cette machine. La conversation est lue dans le fil ${deName(a)} seulement : les messages ${deName(b)} apparaissent quand ${a} les reçoit, et Ledge ne sait pas si ceux ${deName(a)} ont été lus.`,
      empty: (a: string, b: string) => `Aucun message entre ${a} et ${b} pour l’instant.`,
      emptyHint: 'Ils s’afficheront ici, en direct, dès que l’un écrira à l’autre.',
      loadingPeer: (b: string) => `Lecture du fil ${deName(b)}…`
    },
    /** Claude Code's automated cross-session notices (NoticeLine): system events, never the user's words. */
    heldTask: {
      task: (id: string, title: string, giver: string, state: string) => `${id} · ${title} · donnée par ${giver} · ${state}`,
      seeTasks: 'Voir les tâches', pinned: 'Tâche en cours'
    },
    notice: {
      task: 'TÂCHE', taskFrom: (name: string) => `Tâche de ${name}`, seeTask: 'Voir la tâche',
      /** A send to another machine given up before it arrived (#81): to whom, and why, by the daemon's code. */
      dropped: {
        // How long it waited is the daemon's: 7 days towards a declared machine, 30 towards a declaring one.
        expired: (to: string, m: string, days: number) => `Message à ${to} jeté : ${m} injoignable depuis ${days} jours`,
        identity: (to: string, m: string) => `Message à ${to} jeté : la nouvelle identité de ${m} a été acceptée sans l’envoyer`,
        removed: (to: string, m: string) => `Message à ${to} jeté : ${m} a été retirée de vos machines`
      },
      /** A task given to another machine whose result expired there before it came back (#81). */
      taskExpired: (id: string, m: string) => `Tâche ${id} expirée sur ${m} avant que son résultat te parvienne`,
      /** The sender's card of a task it handed over (issue #92), by what it did. */
      taskOut: {
        give: (n: string) => `Tâche confiée à ${n}`, pass: (n: string) => `Tâche passée à ${n}`, done: (n: string) => `Tâche rendue à ${n} (terminée)`,
        refuse: (n: string) => `Tâche refusée, rendue à ${n}`, cancel: (n: string) => `Tâche annulée pour ${n}`
      },
      kicker: 'Avis automatique', other: 'Avis automatique entre sessions', anotherSession: 'une autre session',
      idle: (n: string, time?: string) => `${n} a terminé${time ? ` · ${time}` : ''}`,
      exited: (n: string, time?: string) => `Session ${n} fermée${time ? ` · ${time}` : ''}`,
      unavailable: (n: string) => `Aucun avis de fin à attendre de ${n}`,
      expired: (n: string) => `Plus d’avis de fin attendu de ${n} : délai dépassé`,
      messages: (count: number, to: string) => (count > 1 ? `${count} messages à ${to}` : `Message à ${to}`),
      status: {
        held: (many: boolean) => `retenu${many ? 's' : ''} : en attente d’approbation`,
        denied: (many: boolean) => `non remis : refusé${many ? 's' : ''} par son utilisateur`,
        expired: (many: boolean) => `non remis : jamais approuvé${many ? 's' : ''}`,
        refused: (many: boolean) => `non remis : la session ${many ? 'les' : 'le'} refuse`,
        dropped: (many: boolean) => `non remis : rejeté${many ? 's' : ''} par sa boîte de réception`,
        delivered: (_many: boolean) => 'remis après approbation',
        unknown: (_many: boolean) => ': avis de remise'
      },
      open: (n: string) => `Ouvrir ${n}`
    },
    plan: {
      kicker: 'Plan proposé', fallback: 'Plan',
      statuses: { proposed: 'En attente de votre accord', open: 'Proposé', approved: 'Approuvé', revised: 'Révisé ensuite' } as Record<PlanStatus, string>,
      more: (n: number) => plural(n, `… et ${n} autre étape`, `… et ${n} autres étapes`), steps: (n: number) => plural(n, `${n} étape`, `${n} étapes`),
      readPlan: 'Lire le plan', openBeside: 'Ouvert à côté',
      approved: 'Plan approuvé', approvedAuto: 'Plan approuvé · mode automatique', toRevise: 'Plan à revoir',
      by: (n: string) => `Plan proposé par ${n}`, tab: (t: string) => `Plan · ${t}`,
      // « Répondez sous le fil : [Y] approuver · [N] continuer à planifier », the keys drawn as keys.
      answerHint: { lead: 'Répondez sous le fil :', approve: 'approuver', keep: 'continuer à planifier' },
      summary: (n: number, s: string) => plural(n, `${n} étape : ${s}`, `${n} étapes : ${s}`)
    },
    todos: {
      workPlan: 'Plan de travail', updated: 'plan de travail mis à jour',
      allDone: 'Tout est fait', paused: 'En pause',
      doneOf: (d: number, n: number) => `${d}/${n} faites`, inProgress: (t: string) => `en cours : ${t}`,
      boxes: { completed: 'Fait', in_progress: 'En cours', pending: 'À faire' } as Record<TodoStatus, string>
    }
  },
  launch: {
    prompt: 'Consigne', placeholder: 'Que doit faire l’agent ? Décrivez le résultat attendu.',
    suggestions: 'Suggestions', ideas: ['Relire la dernière pull request', 'Corriger les tests qui échouent', 'Mettre à jour la documentation'] as readonly string[],
    agent: 'Agent', agentHint: 'Le moteur de cette session', change: 'Changer', chooseFor: 'Choisir pour cette session', byDefaultTag: 'Par défaut', thisSession: 'Cette session', defaultMark: 'Défaut',
    isDefault: 'Présélectionné pour vos prochaines sessions.', defaultStays: (n: string) => `Votre défaut reste ${n}.`, setDefault: (n: string) => `Définir ${n} par défaut`, doneChoosing: 'Terminer le choix',
    onlyThisOne: (n: string) => `Pour cette session uniquement. Défaut : ${n}.`, backToDefault: 'Revenir au défaut',
    switched: (n: string) => `${n} pour cette session. Consigne, projet et dépôts conservés ; modèle remis au défaut de l’agent.`, defaultSaved: (n: string) => `${n} sera présélectionné pour les prochaines sessions.`,
    agyHint: 'Démarre dans le mode d’agy (Auto) ; ledge agy --mode plan pour un autre.',
    ompNative: 'Conversation pilotée dans Ledge. Seul le shell libre reste disponible, sans suivi terminal OMP.',
    approval: 'Autorisations', approvalOutdated: 'Mettez à jour Ledge sur cette machine pour choisir les autorisations d’OMP : il demandera avant chaque écriture ou commande.',
    approvals: { 'always-ask': ['Demander', 'Avant chaque écriture ou commande'], write: ['Fichiers auto', 'Écrit sans demander, demande avant les commandes'], yolo: ['Auto', 'Approuve tout, commandes comprises'] } as Record<OmpApproval, readonly [string, string]>,
    tools: { claude: ['Claude Code', 'Conception, revue'], codex: ['Codex', 'Code et tests'], cursor: ['Cursor Agent', 'Dans l’éditeur'], agy: ['Antigravity CLI', 'Google'], omp: ['OMP', 'Piloté en natif'] } as Record<'claude' | 'codex' | 'cursor' | 'agy' | 'omp', readonly [string, string]>,
    project: 'Projet', machine: 'Machine', offline: 'hors ligne', offlineTitle: 'Hors ligne : reconnectez la machine dans les réglages',
    repos: (m: string) => `Dossiers et dépôts sur ${m}`, noGit: 'Dossier sans Git', notFound: 'introuvable', oneRepo: (t: string) => `Un seul dossier ou dépôt pour ${t}`,
    noRepos: (p: string, m: string) => `Aucun dossier ni dépôt de ${p} sur ${m}.`, editProject: 'Modifier le projet',
    noProjects: 'Aucun projet pour l’instant.', noProjectsBody: 'Créez un projet pour y lancer des agents.', newProject: 'Nouveau projet',
    agentName: 'Nom de l’agent', agentNameAuto: (n: string) => `${n} (au hasard)`, agentNameHint: 'C’est son adresse : les autres agents lui écrivent sous ce nom. Lettres, chiffres, - et _ ; un nom déjà pris reçoit un suffixe.',
    pastNames: 'Déjà utilisés dans ce projet',
    newAgent: 'Un nouvel agent', joins: (n: string, t: string) => `${n} rejoindra la table ${t}`, seat: (n: number, m: string, r: string) => `Place ${n} · ${m} · ${r}`, noRepo: 'aucun dossier ni dépôt',
    missing: { prompt: 'Écrivez la consigne', machine: 'Aucune machine en ligne', repos: 'Choisissez au moins un dossier ou un dépôt', name: 'Choisissez un autre nom pour la session' } as Record<'prompt' | 'machine' | 'repos' | 'name', string>,
    cancel: 'Annuler', launch: 'Lancer', launching: 'Lancement…',
    started: (n: string, t: string) => `${n} démarre à la table ${t}.`, startedNoTable: (n: string) => `${n} démarre, sans projet.`, refused: (m: string) => `Démarrage refusé : ${m}`,
    timeout: 'Le démarrage n’a pas répondu. Vérifiez la machine puis réessayez.',
    modelOf: (t: string) => `Modèle de ${t}`, remembered: 'Dernier choix pour ce projet retenu',
    byDefault: 'Par défaut', byDefaultHint: 'Celui que l’agent prend de lui-même', defaultBadge: 'défaut',
    exactId: 'Identifiant exact, passé tel quel', currentBadge: 'actuel',
    searchModel: 'Chercher un modèle ou taper un identifiant', searchFew: 'Chercher, ou taper un identifiant', searchMany: (n: number) => `Chercher parmi ${n} modèles, ou taper un identifiant`, resultCount: (n: number, total: number) => `${n} sur ${total}`,
    useAsIs: 'Utiliser tel quel', noMatch: 'Aucun modèle ne correspond.', notAnId: 'Aucun modèle ne correspond, et ce n’est pas un identifiant de modèle.', moreModels: (n: number) => `${n} autres : tapez pour les chercher`,
    modelsLoading: 'Lecture des modèles de la machine…', modelsUnavailable: (e: string) => `Liste des modèles indisponible (${e}) : le défaut et un identifiant exact restent possibles.`,
    agyOutdated: 'Antigravity CLI ne peut pas être lancé ici : mettez à jour Ledge sur cette machine.', agyUnavailable: (e: string) => `Antigravity CLI ne peut pas être lancé sur cette machine (${e}). Choisissez un autre agent ou installez agy là-bas ; rien n’est changé à votre place.`,
    ompOutdated: 'OMP ne peut pas être lancé ici : mettez à jour Ledge sur cette machine.', ompUnavailable: (e: string) => `OMP ne peut pas être lancé sur cette machine (${e}). Choisissez un autre agent ou réparez OMP là-bas ; rien n’est changé à votre place.`,
    modelsOutdated: 'Mettez à jour Ledge sur cette machine pour choisir le modèle.',
    effort: 'Effort', effortHint: 'Temps de réflexion par tour', cursorEffort: 'Effort compris dans le nom du modèle', lessEffort: 'Moins d’effort', moreEffort: 'Plus d’effort',
    efforts: { low: 'Bas', medium: 'Moyen', high: 'Élevé', xhigh: 'Très élevé', max: 'Max', ultra: 'Ultra' } as Record<string, string>,
    modelHints: { 'claude:fable': 'Le plus capable', 'claude:opus': 'Très capable, plus lent', 'claude:sonnet': 'Équilibré, usage courant', 'claude:haiku': 'Rapide et économique' } as Record<string, string>,
    pickSummary: (m: string, e?: string) => (e ? `${m} · ${e}` : m),
    /** The IDE's New session modal (docs/mockups/ledge-ide-interactive.html, launchPage()). */
    modal: {
      opensIn: { active: 'S’ouvre dans le groupe actif.', right: 'S’ouvre dans un groupe à droite.' } as Record<'active' | 'right', string>,
      keys: 'Ctrl+Entrée lance, Échap ferme.',
      project: 'Projet', where: 'Où travailler', onBranch: (b: string) => `Sur ${b}, dans le dossier du projet`, inFolder: 'Dans le dossier du projet',
      agent: 'Agent', model: 'Modèle', permissions: 'Permissions', message: 'Premier message',
      open: 'Ouvrir', openActive: 'Dans le groupe actif', openRight: 'À droite',
      limit: (pct: string, reset: string | null) => `Limite 5 h ${pct}${reset ? ` · réinit. ${reset}` : ''}`, limitMonth: (pct: string, reset: string | null) => `Limite du mois ${pct}${reset ? ` · réinit. ${reset}` : ''}`,
      limitWeek: (pct: string, reset: string | null) => `Limite de la semaine ${pct}${reset ? ` · réinit. ${reset}` : ''}`, limitUnread: 'Limite non lue',
      offline: 'hors ligne', launch: 'Lancer', launchKeys: 'Ctrl Entrée', cancel: 'Annuler',
      // docs/mockups/ledge-sidebar-names.html, card 4: the name stands in the title and is edited there (it replaced #15's switch).
      name: 'Nom', renameTip: 'Renommer', editHint: (n: string) => `Entrée valide le nom · Échap revient à ${n}`,
      cleaned: (n: string) => `La session s’appellera ${n} : espaces et ponctuation sont retirés.`,
      nameTaken: (n: string, p: string) => `${n} est déjà le nom d’une session de ${p}. Choisissez un autre nom, ou laissez vide.`,
      nameTakenBy: (n: string, o: string) => `${n} est déjà pris : ${o} porte ce nom.`,
      nameReserved: 'ledge est réservé à Ledge lui-même. Choisissez un autre nom.'
    }
  },
  projects: {
    /** A project of another machine's Ledge, edited from this PC (docs/mockups/ledge-remote-projects.html, card 2). */
    livesOn: { title: (m: string) => `Ce projet vit dans le Ledge de ${m}.`, body: (m: string) => `Vos changements y sont enregistrés ; ${m} et ce PC voient le même projet.` },
    titles: {
      new: 'Nouveau projet', edit: (n: string) => `Modifier ${n}`, delete: (n: string) => `Supprimer ${n}`,
      scan: 'Ledge prépare un projet', proposal: 'Proposition de Ledge', proposalFor: (n: string) => `Proposition de Ledge pour ${n}`
    },
    name: 'Nom', namePlaceholder: 'Ex. Paper Rendering', color: 'Couleur',
    colors: { blue: 'Bleu', green: 'Vert', amber: 'Ambre', violet: 'Violet', teal: 'Sarcelle', pink: 'Rose', red: 'Rouge', slate: 'Ardoise' } as Record<ProjectColor, string>,
    description: 'Description', optional: 'facultatif', descriptionPlaceholder: 'Une phrase qui dit à quoi sert le projet',
    // Issue #2 (docs/mockups/ledge-project-folders.html) : les dossiers, obligatoires et visibles.
    folders: 'Dossiers du projet', required: 'obligatoire',
    foldersHint: 'Les dossiers où travaillent les agents de ce projet. Ledge y range les sessions qui s’y lancent.',
    kept: 'Retenus', add: 'Ajouter un dossier', closeBrowser: 'Fermer le navigateur',
    none: 'Aucun dossier retenu pour l’instant. Choisissez-en un ci-dessous.', noneErr: 'Aucun dossier retenu. Ajoutez-en au moins un ci-dessous.',
    bannerTitle: 'Ce projet n’a aucun dossier.', bannerBody: 'Ajoutez-en un pour pouvoir enregistrer vos changements. Supprimer le projet reste possible.',
    previewNone: 'aucun dossier', branchTitle: 'Branche par défaut détectée', noGit: 'Dossier sans Git',
    notFound: 'introuvable', offline: 'hors ligne', remove: (n: string, m: string) => `Retirer ${n} (${m})`, addRepo: 'Ajouter un dossier ou un dépôt',
    fileToo: 'Ranger aussi',
    /** Issue #160, option B (docs/mockups/ledge-same-repo-machines.html, cards 3 and 4): the folders grouped by repository, the
     *  clones of other machines found by their Git origin, the switch, the excluded clones. */
    repos: 'Dépôts',
    autoClones: { title: 'Inclure les clones de ces dépôts sur vos autres machines', body: 'Ledge reconnaît un dépôt par son origine Git. Un clone sur la VM rejoint le projet sans rien faire.' },
    foundAuto: 'trouvé par son origine', addedByYou: 'ajouté par vous', exclude: 'Exclure de ce projet', excluded: 'exclu', reinclude: 'Réinclure',
    offMachine: (m: string) => `${m} déconnectée · gardé`,
    noOrigin: 'sans origine Git',
    problems: { name_empty: 'Donnez un nom au projet', no_folder: 'Ajoutez au moins un dossier au projet : sans dossier, Ledge ne peut pas y ranger les sessions.', name_taken: 'Ce nom est déjà utilisé par un autre projet', repo_duplicate: 'Ce dossier est en double', gone: 'Ce projet a été supprimé entre-temps',
      repo_taken: (p: string) => `Ce dossier est déjà dans ${p}` },
    refused: {
      offline: 'Le daemon local est hors ligne : rien n’a été enregistré.', outdated: 'Le daemon local est trop ancien pour les projets : mettez-le à jour.',
      invalid: 'Le daemon a refusé ce projet.', timeout: 'Le daemon n’a pas confirmé l’enregistrement.',
      folder_required: 'Ajoutez au moins un dossier au projet : sans dossier, Ledge ne peut pas y ranger les sessions.',
      last_folder: 'Un projet garde au moins un dossier. Ajoutez-en un autre avant de retirer celui-ci, ou supprimez le projet.'
    } as Record<SaveRefusal, string>,
    /** The same refusals in another machine's project (docs/mockups/ledge-remote-projects-ssh-texts.md §2): they name the machine
     *  at fault, `outdatedLocal` when this PC's daemon is the one too old to carry its projects. */
    refusedRemote: {
      offline: (m: string) => `${m} est hors ligne : rien n’a changé.`,
      outdated: (m: string) => `Le Ledge de ${m} est trop ancien pour ses projets : mettez-le à jour.`,
      outdatedLocal: (m: string) => `Le Ledge de ce PC est trop ancien pour les projets de ${m} : mettez-le à jour.`
    },
    preview: (n: number, ms: string) => `${n} dépôt${plural(n, '', 's')}${ms ? ` sur ${ms}` : ''}`, firstSession: ' · la table apparaîtra avec la première session', newName: 'Nouveau projet',
    create: 'Créer le projet', save: 'Enregistrer', saving: 'Enregistrement…', cancel: 'Annuler', deleteProject: 'Supprimer le projet',
    saved: (n: string) => `${n} enregistré.`,
    created: (n: string) => `Projet ${n} créé. Il apparaîtra dans la barre latérale et l’atelier avec sa première session.`,
    createdWith: (n: string, names: readonly string[]) => `Projet ${n} créé. ${new Intl.ListFormat('fr', { type: 'conjunction' }).format(names)} ${plural(names.length, 'rejoint', 'rejoignent')} sa table.`,
    /** The deletion view (`.pe-delete`): `names` is the agents' names already joined (four at most, then « … »). */
    delete: {
      lead: (n: string) => `${n} disparaît de la barre latérale et de l’atelier. Ses dépôts restent intacts sur vos machines.`,
      noAgents: 'Aucun agent à cette table.',
      agents: (n: number, names: string) => `${n} agent${plural(n, '', 's')} (${names})`,
      toNone: (n: number) => `${plural(n, 'passera', 'passeront')} dans « Sans projet ».`,
      toProject: (n: number, p: string) => `${plural(n, 'rejoindra', 'rejoindront')} ${p}.`,
      rules: (n: number) => `${n} dossier${plural(n, '', 's')} mémorisé${plural(n, '', 's')}`,
      rulesForget: (n: number) => plural(n, 'sera oublié.', 'seront oubliés.'),
      rulesMove: (n: number) => plural(n, 'pointera vers ce projet.', 'pointeront vers ce projet.'),
      noRules: 'Aucun dossier mémorisé.',
      reposMove: (n: number, p: string) => `${n} dépôt${plural(n, '', 's')} ${plural(n, 'rejoindra', 'rejoindront')} ${p}.`,
      reposGone: (n: number) => `${n} dépôt${plural(n, '', 's')} ${plural(n, 'quittera', 'quitteront')} Ledge (les dossiers restent sur vos machines).`,
      their: 'Ses agents', none: 'Sans projet', moveTo: 'Déplacer vers…', target: 'Projet de destination',
      confirm: (n: string) => `Supprimer ${n}`, moveAndDelete: 'Déplacer et supprimer',
      done: (n: string) => `${n} supprimé.`,
      doneMoved: (k: number, p: string) => ` ${k} agent${plural(k, '', 's')} ${plural(k, 'rejoint', 'rejoignent')} ${p}.`,
      doneNone: (k: number) => ` ${k} agent${plural(k, '', 's')} ${plural(k, 'passe', 'passent')} dans « Sans projet ».`
    },
    /** Why Ledge proposes a repository (`small.pe-why`, after « Ledge · »); `chat` is the LLM's own reason. */
    why: (w: Why): string => w.kind === 'remote' ? `Même remote ${w.remote}${w.machines.length > 1 ? `, sur ${andList(w.machines)}` : ''}`
      : w.kind === 'agent' ? `Dossier ouvert par ${andList(w.names)}`
      : w.kind === 'naming' ? `Nommé ${w.stem}-*`
      : w.kind === 'name' ? (w.in === 'remote' ? `Remote ${w.value} proche de « ${w.word} »` : w.in === 'manifest' ? `Manifeste « ${w.value} » proche de « ${w.word} »` : `Nom proche de « ${w.word} »`)
      : `Rangé dans ${w.parent}`,
    /** « Laisser Ledge faire » (lot 11): the offer, the scan's steps, the proposal. */
    ledge: {
      offerTitle: 'Pas envie de chercher les dépôts vous-même ?',
      offerBody: 'Ledge parcourt vos machines, regroupe les dépôts qui vont ensemble et vous propose un projet à vérifier.',
      offer: 'Laisser Ledge faire', ask: 'Demander à Ledge',
      /** The offer once a name is typed (#22); `browse` opens the folder browser after a scan cut short. */
      searchFor: (name: string) => `Chercher les dépôts de « ${name} »`, browse: 'Parcourir les dossiers',
      scanning: (ms: readonly string[]) => `Ledge parcourt ${ms.length ? andList(ms) : 'vos machines'}…`,
      step: (s: ScanStep): string => s.state === 'waiting' ? `Parcourt ${s.label}…`
        : s.state === 'done' ? `${s.label} · ${s.repos} dépôt${plural(s.repos, '', 's')} trouvé${plural(s.repos, '', 's')}${s.truncated ? ' · parcours limité' : ''}`
        : s.state === 'outdated' ? `${s.label} : daemon trop ancien, ignorée`
        : s.state === 'timeout' ? `${s.label} n’a pas répondu, ignorée`
        : s.state === 'failed' ? `${s.label} : le parcours a échoué, ignorée`
        : `${s.label} hors ligne, ignorée`,
      compared: 'Remotes et sessions comparés',
      proposes: 'Ledge propose', check: 'Décochez ce qui ne va pas, puis validez : rien n’est créé avant.',
      summary: (s: Summary): string => {
        const n = `${s.repos} dépôt${plural(s.repos, '', 's')}`;
        const on = s.machines.length ? `sur ${andList(s.machines)}` : '';
        const head = s.target ? `${n} de plus pour ${s.target}${on ? `, ${on}` : ''}.` : `${n}${on ? ` ${on}` : ''}.`;
        return head + (s.agents.length ? ` À ranger aussi : ${andList(s.agents)}.` : '');
      },
      nothing: 'Tous les dépôts trouvés appartiennent déjà à un projet. Ajoutez-en un à la main.',
      /** Appended to the proposal and to « nothing »: the machines whose walk was cut short, so what was found may not be all. */
      limited: (ms: readonly string[]) => ` · parcours limité sur ${andList(ms)}`,
      unscanned: 'Aucune machine n’a pu être parcourue.', again: 'Relancer',
      why: 'Ledge · ', keep: (n: string, m: string) => `Garder ${n} (${m})`, addTo: (n: string) => `Ajouter à ${n}`,
      gone: 'Cette proposition n’existe plus.',
      already: (n: string) => `Tout est déjà dans ${n}.`
    },
    picker: {
      machines: 'Machine à parcourir', offline: 'hors ligne',
      offlineBody: (m: string) => `${m} est hors ligne. Reconnectez-la dans Réglages › Machines pour parcourir ses dossiers.`,
      crumbs: 'Dossier courant', root: 'racine', parent: 'Dossier parent', contents: (d: string, m: string) => `Contenu de ${d} sur ${m}`,
      open: (n: string) => `Ouvrir ${n}`,
      /** A repository in the browser against the project's (#160, card 4): the same origin, or another one (a fork, still addable). */
      sameOrigin: (p: string) => `même dépôt que ${p}`, otherOrigin: 'autre origine',
      noGit: 'sans Git', add: 'Ajouter', added: 'Ajouté', addLabel: (n: string, m: string) => `Ajouter ${n} (${m})`, addedLabel: (n: string) => `${n} déjà ajouté`,
      typed: (m: string) => `Chemin sur ${m}`, typedPlaceholder: (m: string) => `Ou saisissez un chemin sur ${m}`,
      offlinePath: (m: string) => `${m} est hors ligne : impossible de vérifier ce chemin.`, notFound: (m: string) => `Dossier introuvable sur ${m}.`,
      alreadyListed: 'Ce dossier est déjà dans la liste.', absolute: 'Saisissez un chemin complet, qui commence par /.',
      ownedBy: (p: string) => `Déjà dans ${p}`, ownedLabel: (n: string, p: string) => `${n} est déjà dans ${p}`,
      timeout: 'Le dossier n’a pas répondu.', retry: 'Réessayer',
      /** « Nouveau dossier » (#32): made in the folder shown, on its machine. */
      newFolder: 'Nouveau dossier', newFolderName: (d: string, m: string) => `Nom du nouveau dossier dans ${d} sur ${m}`,
      create: 'Créer', creating: 'Création…', cancel: 'Annuler', created: (n: string, m: string) => `${n} créé sur ${m}.`,
      nameEmpty: 'Saisissez un nom pour le dossier.', nameInvalid: 'Choisissez un nom sans /, autre que . et ..',
      exists: (n: string) => `${n} existe déjà ici.`, createOffline: (m: string) => `${m} est hors ligne : le dossier n’a pas été créé.`,
      createTimeout: (m: string) => `${m} n’a pas répondu : vérifiez le dossier avant de réessayer.`, createFailed: (why: string) => `Le dossier n’a pas été créé : ${why}`
    }
  },
  images: {
    remove: "Retirer l'image", tooLarge: 'Image trop lourde, même réduite', notImage: "Ce fichier n'est pas une image", max: '5 images au plus par message',
    dialog: "Répondez d'abord à la question, l'image partira après", lost: 'Les images de ce message ont été perdues', failed: 'Image non envoyée',
    capture: 'Capture', unavailable: 'Image indisponible', close: 'Fermer', prev: 'Image précédente', next: 'Image suivante', copy: 'Copier', copied: 'Copié', save: 'Enregistrer…'
  },
  machines: { destination: 'Destination', choose: (name: string) => `Sur ${name}.`, local: 'Cette machine', offline: 'Hors ligne' },
  whatsNew: {
    title: (v: string) => `Nouveautés de Ledge ${v}`, updated: (v: string) => `Ledge a été mis à jour en ${v}`,
    none: 'Les notes de cette version ne sont pas sur cette machine. Elles sont sur sa release GitHub.',
    skipped: (from: string) => `Tu venais de Ledge ${from} : les notes des versions intermédiaires sont sur les releases GitHub.`,
    release: 'Release GitHub', all: 'Toutes les releases', later: 'Plus tard', update: 'Mettre à jour', open: 'Nouveautés'
  },
  /** « What's up ? » (docs/mockups/ledge-whats-up.html): the release's clips at the first start after an update, and « Revoir ». */
  whatsUp: {
    title: 'What’s up ?',
    since: (n: number, from: string) => n === 1 ? `Une nouveauté depuis la ${from}` : `${n} nouveautés depuis la ${from}`,
    skipped: (from: string, to: string, n: number) => `Tu passes de la ${from} à la ${to} · ${plural(n, `${n} nouveauté`, `${n} nouveautés`)}`,
    count: (n: number) => n === 1 ? 'Une nouveauté' : `${n} nouveautés`,
    inRelease: 'Dans cette version', position: (i: number, n: number) => `${i} sur ${n}`,
    close: 'Fermer (Échap)', play: 'Lire (Espace)', pause: 'Pause (Espace)', playBig: 'Lire', seek: 'Avancer dans la vidéo',
    unreadable: 'La vidéo ne se lit pas', unreadableBody: (file: string) => `Le fichier ${file} manque ou ne se lit pas ici. Le texte ci-dessous dit l’essentiel.`,
    keep: 'Ne plus afficher pour cette version', notes: 'Notes de version',
    prev: 'Précédente', prevTitle: 'Précédente (←)', skip: 'Passer', next: 'Suivant', nextTitle: 'Suivante (→)', finish: 'Terminer', finishTitle: 'Fermer', closeOne: 'Fermer',
    reopen: 'Revoir What’s up ?', palette: 'What’s up ? — revoir les nouveautés', paletteHint: (v: string, n: number) => `${v} · ${plural(n, `${n} vidéo`, `${n} vidéos`)}`
  },
  /** The detached Atelier (#21): its own window, beside the session the main window keeps. */
  detached: {
    detach: 'Détacher l’Atelier', detachTitle: 'Ouvrir l’Atelier dans sa propre fenêtre',
    away: 'L’Atelier est dans sa propre fenêtre', awayBody: 'Les sessions que vous y ouvrez s’affichent ici.',
    show: 'Afficher l’Atelier', attach: 'Rattacher ici', attachTitle: 'Remettre l’Atelier dans la fenêtre principale'
  },
  time: { seconds: (n: number) => `${n} s`, minutes: (n: number) => `${n} min`, hours: (n: number) => `${n} h`, locale: 'fr-FR' },
  /** The local daemon is away. */
  offline: 'Le daemon local est hors ligne.',
  stateLabel: { approval: 'Votre accord', question: 'Une question', starting: 'Démarrage', idle: 'Disponible', working: 'Au travail', done: 'Terminée', error: 'Erreur', readonly: 'Lecture seule' } as Record<BotState, string>,
  botLabel: { starting: 'Démarrage', working: 'Au travail', approval: 'Attend votre accord', question: 'A une question', idle: 'Disponible', error: 'Erreur', done: 'Terminée', readonly: 'Lecture seule' } as Record<BotState, string>,
  botReadOnly: 'Lecture seule',
  botNotLive: 'Figé',
  resident: { name: 'Ledge', offline: 'Ledge · connexion perdue' },
  /** The copy button of a code block in a session's thread (#71). */
  codeBlock: { copy: 'Copier le code', copied: 'Copié' },
  /** The IDE interface (preview): its switch in Settings › General, then each lot's own copy. */
  ide: {
    setting: 'Interface IDE (aperçu)',
    /** The Atelier tab's bar (mockup atelierPage() `.abar`): its « Détacher ». */
    atelierDetach: 'Détacher',
    atelierBack: 'Ramener',
    /** R2: the same session's screen is shown in another group; this tab brings it back. */
    agentElsewhere: 'Terminal affiché dans l’autre groupe', showHere: 'Afficher ici',
    terminalTitle: (name: string) => `>_ ${name} · tmux`, termAttached: 'attaché', termReadOnly: 'lecture seule',
    settingHint: 'Groupes d’onglets, panneaux et barre d’activité, à la manière de VS Code. L’ancienne interface reste disponible tant que l’aperçu dure.',
    settingOff: 'Interface IDE (aperçu) désactivée',
    /** The Rigs view (IDE lot 7b): the machine menu, its rows and their actions. */
    // #40 D3 (docs/mockups/ledge-remove-chat-d1-d3-d6.html, card 5): the Tasks view of the activity bar.
    tasksView: 'Tâches (Ctrl+/)', tasksOpen: (n: number) => plural(n, `${n} ouverte`, `${n} ouvertes`),
    rigsView: {
      seatBgTip: (n: number) => `Disponible · ${n} ${plural(n, 'sous-agent', 'sous-agents')} au travail`,
      launch: 'Lancer', launchTitle: 'Lancer un rig…', machine: (label: string) => `Machine : ${label}`, machines: 'Machines',
      local: 'locale', ssh: 'SSH', manage: 'Gérer les machines…', add: 'Ajouter une machine',
      runningRigs: (n: number) => (n === 1 ? '1 rig en marche' : `${n} rigs en marche`), openrigStopped: 'OpenRig arrêté',
      daemon: 'Daemon', fold: (name: string) => `Replier ${name}`, unfold: (name: string) => `Déplier ${name}`,
      startOpenrig: 'Démarrer OpenRig',
      noOperator: 'L’operator ne peut pas t’aider à composer un rig.',
      whatDaemon: 'le daemon',
      start: (what: string) => `Démarrer ${what}`, restart: (what: string) => `Redémarrer ${what}`, stop: (what: string) => `Arrêter ${what}`,
      confirmStop: 'Confirmer l’arrêt', confirmRestart: 'Confirmer le redémarrage', cancel: 'Annuler'
    },
    /** The OpenRig page of the IDE (lot 7d, mockup orPageB()). */
    openrigPage: {
      sections: { missions: 'Missions', topology: 'Topologie', specs: 'Spécifications', infrastructure: 'Infrastructure' } as Record<'missions' | 'topology' | 'specs' | 'infrastructure', string>,
      settings: 'Réglages OpenRig',
      /** 8B (docs/mockups/ledge-suivi-demandes.html, card 8 · B): the machine's OpenRig person and when its news reach Ledge. */
      person: {
        title: 'Ta personne', who: 'Personne', isDefault: 'par défaut', delivery: 'Remise des nouvelles',
        classA: 'Tout de suite, en alerte (A)', classB: 'Tout de suite (B)', classC: 'Résumé toutes les 4 h (C)', classD: 'Résumé quotidien (D)',
        toB: 'Recevoir tout de suite (B)', sending: 'Envoi…',
        failed: { offline: 'La machine est hors ligne.', uncertain: 'Pas de réponse : la classe a peut-être changé. Réessaie.', refused: (message: string) => `OpenRig a refusé : ${message}`, not_default_person: 'ledge n’est pas ta personne par défaut dans OpenRig.' },
        hint: 'En classe C ou D, OpenRig garde les nouvelles et les décisions pour le résumé : elles n’arrivent pas dans Ledge entre deux résumés.'
      },
      nav: 'Sections d’OpenRig', rail: (machine: string) => `OpenRig sur ${machine}`,
      unknownMachine: 'Machine inconnue : elle ne fait plus partie de tes machines.',
      running: 'en marche', stopped: 'arrêté', since: (version: string, time: string) => `${version} · depuis ${time}`,
      seats: (n: number) => `${n} ${n > 1 ? 'sièges' : 'siège'}`, rigsOf: (running: number, total: number) => `${running} sur ${total}`, runningOn: (machine: string) => `en marche sur ${machine}`,
      active: (n: number) => `${n} ${n > 1 ? 'actifs' : 'actif'}`, waiting: (n: number) => (n === 0 ? 'personne n’attend' : `${n} t’attend${n > 1 ? 'ent' : ''}`),
      waitingTitle: 'T’attendent', kind: { perm: 'permission', ask: 'question' } as Record<'perm' | 'ask', string>,
      recent: 'Dernières commandes', seeAll: 'Tout voir',
      notInstalled: 'non installé', rigs: (n: number) => `${n} ${n > 1 ? 'rigs' : 'rig'}`,
      asksCount: (n: number) => plural(n, '1 demande', `${n} demandes`),
      onStart: 'Au démarrage', relaunch: 'Relancer les rigs qui tournaient', noKernel: 'Démarrer sans le kernel',
      perm: 'Permissions au lancement', permHint: 'Valeur proposée quand tu lances un rig. Chaque rig garde la sienne.',
      beforeStop: 'Avant un arrêt', snapshot: 'Prendre un snapshot du rig', askBusy: 'Demander confirmation même si aucun siège ne travaille',
      /** #164: where Ledge finds the specs (text and code alternating, odd parts are code). */
      repoSpecs: 'Specs des dépôts', repoSearch: ['Chercher ', 'openrig/*.yaml', ' dans les dossiers de mes projets'] as readonly string[],
      repoUnread: 'Ledge n’a pas pu lire ce réglage sur cette machine.', repoUnsaved: 'Ledge n’a pas pu garder ce choix.',
      /** #163: the coordinator in place of the kernel (docs/mockups/ledge-openrig-gate-board-flow.html §11, « Page OpenRig · Coordination »). */
      coord: {
        title: 'Coordination',
        kernelRuns: (n: number) => `Le kernel tourne (${n} ${n > 1 ? 'sièges' : 'siège'}).`,
        offer: 'Tu peux le remplacer par un coordinateur : un seul agent, Ledge, que tu règles et vois ici.',
        step: 'Étape', what: 'Ce que Ledge fait', state: 'État',
        /** Each step: its name, then what Ledge does, text and code alternating (odd parts are code). */
        steps: [
          { name: '1 · Créer le coordinateur', what: ['Installe ', 'openrig/coordinator.yaml', ' et son ', 'role.md', ', lance ', 'rig up ledge'] },
          { name: '2 · Le déclarer receveur', what: ['', 'rig config set agents.operator_session coord-agent@ledge'] },
          { name: '3 · Arrêter le kernel', what: ['', 'rig down kernel', ' (il reste arrêté aux démarrages suivants) et ', 'OPENRIG_NO_KERNEL=1', ' au lancement du daemon'] },
          { name: '4 · Vérifier', what: ['Le coordinateur répond, une ligne d’essai fait l’aller-retour, le kernel ne redémarre pas'] }
        ] as ReadonlyArray<{ name: string; what: readonly string[] }>,
        states: { running: 'en cours…', done: 'fait', failed: 'échec', skipped: 'non lancé' } as Record<'running' | 'done' | 'failed' | 'skipped', string>,
        runtime: 'Runtime', model: 'Modèle', modelPlaceholder: 'par défaut', folder: 'Dossier', folderPlaceholder: '~ (ton dossier personnel)',
        folderHint: 'Un chemin absolu, ou rien pour ton dossier personnel.',
        warn: ['Les sièges du kernel s’arrêtent. Ce qu’ils tenaient (lignes ouvertes de Max) est repris par le coordinateur : Ledge les liste avant et les lui confie. Retour arrière possible : « Revenir au kernel » relance ', 'rig up kernel --existing', ' et rend le rôle de receveur à Max.'] as readonly string[],
        rows: (n: number) => (n === 0 ? 'Aucune ligne ouverte de Max à confier au coordinateur' : n === 1 ? '1 ligne ouverte de Max sera confiée au coordinateur' : `${n} lignes ouvertes de Max seront confiées au coordinateur`),
        later: 'Plus tard', again: 'Remplacer par un coordinateur…', replace: 'Remplacer le kernel', back: 'Revenir au kernel', cancel: 'Annuler',
        switching: 'Remplacement en cours…',
        tooOld: 'Le remplacement demande OpenRig 0.8.1 ou plus récent.',
        confirmReplace: (machine: string) => `Remplacer le kernel sur ${machine} ?`,
        stopping: (seats: string) => `S’arrêtent : ${seats}`,
        confirmBack: (machine: string) => `Revenir au kernel sur ${machine} ?`,
        backNote: ['Le coordinateur s’arrête, ', 'rig up kernel --existing', ' relance le kernel et Max redevient le receveur. Ses lignes ouvertes reviennent à Max.'] as readonly string[],
        /** The switch half done, read from OpenRig: the coordinator receives while the kernel still runs. */
        incomplete: 'Bascule incomplète : le kernel tourne encore alors que le coordinateur reçoit les demandes.',
        seat: 'Ledge', seatRole: 'coordinateur'
      },
      /** #164: « Spécifications » (docs/mockups/ledge-openrig-screens-complete.html, screen `spec`). */
      specs: {
        title: 'Spécifications', list: 'Specs', loading: 'Lecture des specs…', retry: 'Réessayer', start: 'Démarrer OpenRig',
        groups: { repo: 'Dans tes dépôts', user: 'À toi', ledge: 'De Ledge', builtin: 'Livrées avec OpenRig', agent: 'Agents' } as Record<'repo' | 'user' | 'ledge' | 'builtin' | 'agent', string>,
        kinds: { rig: 'rig', coordinator: 'coordinateur', agent: 'agent' }, unreadable: 'illisible', running: 'en marche',
        unread: (projects: string) => `N’a pas répondu à temps : ${projects}.`,
        libraryStopped: 'Les autres specs viennent de la bibliothèque d’OpenRig, illisible tant qu’il est arrêté.',
        libraryAbsent: 'Les autres specs viennent de la bibliothèque d’OpenRig, qui n’est pas installé sur cette machine.',
        libraryFailed: 'Ledge n’a pas pu lire toute la bibliothèque d’OpenRig : il peut en manquer ici.',
        /** Text and code alternating (odd parts are code). */
        noRepo: ['Aucun ', 'openrig/*.yaml', ' dans les dossiers de tes projets.'] as readonly string[], searchOff: 'Ledge ne cherche pas dans les dossiers de tes projets.',
        noTeamSpec: (rig: string) => `Ledge n’a pas trouvé la spec de ${rig} dans cette liste.`,
        emptyTitle: 'Aucune spec sur cette machine', nothingTitle: 'Aucune spec à montrer pour l’instant', emptyText: 'Une spec dit quels agents forment une équipe. Elle apparaît ici dès qu’un fichier existe.',
        offlineText: 'Les specs affichées datent de la dernière lecture.', offlineUnread: 'Ses specs reviennent avec la connexion.',
        failedTitle: (machine: string) => `Ledge n’a pas pu lire les specs de ${machine}.`, outdatedText: 'pour montrer les specs. Mets-le à jour pour les voir.',
        source: { repo: (project: string, file: string) => (project ? `dépôt ${project} · ${file}` : file), builtin: 'livrée avec OpenRig · lecture seule', ledge: 'coordinateur de Ledge · lecture seule', agentShipped: 'agent livré avec OpenRig', agent: (path: string) => `agent · ${path}` },
        tabsLabel: 'Ce que montre la spec', tabs: { composition: 'Composition', yaml: 'YAML', roles: 'Rôles', check: 'Vérifier' } as Record<'composition' | 'yaml' | 'roles' | 'check', string>,
        reading: 'Lecture…', readFailed: 'Lecture impossible.', readAgain: 'Ledge réessaie tant que cette spec est affichée.', readOld: 'Ce qui suit date de la dernière lecture.', gone: 'Cette spec n’est plus dans la liste.',
        broken: {
          title: 'Ledge ne peut pas lire cette spec.', line: (line: number, what: string) => `Ligne ${line} : ${what}`, again: 'Elle se relit dès que le fichier change.',
          why: { too_large: 'Le fichier est trop gros ou trop complexe.', no_access: 'Ledge n’a pas le droit d’ouvrir ce fichier.', not_a_rig_spec: 'Le fichier ne décrit aucune équipe.' } as Record<string, string>
        },
        stopped: 'OpenRig est arrêté : on ne sait pas si ce rig tourne, et rien ne peut être lancé.',
        absent: 'OpenRig n’est pas installé sur cette machine : rien ne peut y être lancé.',
        gaps: (n: number) => plural(n, '1 écart avec ce qui tourne.', `${n} écarts avec ce qui tourne.`),
        gap: {
          model: (who: string) => `${who} a un autre modèle`, access: (who: string) => `${who} a un autre accès`, wider: (who: string) => `${who} a un accès plus large`,
          missing: (who: string) => `${who} est absent`, extra: (seat: string) => `${seat} est en trop`
        },
        runsOn: (model: string) => `tourne sur ${model}`, runsIn: (access: string) => `accès réel : ${access}`, notRunning: 'absent de l’équipe qui tourne',
        nextResume: 'à sa prochaine reprise', defaultAccess: 'accès par défaut', join: ' ; ', unknownOrigin: (rig: string) => `Ledge ne sait pas de quel fichier vient l’équipe ${rig}. Elle est comparée à `,
        otherFile: (rig: string) => `Une équipe ${rig} tourne, mais elle vient d’un autre fichier : `, noAccess: 'Ledge n’a pas pu lire les accès de l’équipe : ils ne sont pas comparés.', someAccess: 'Ledge n’a pas pu lire les accès de certains sièges : ils ne sont pas comparés.',
        noSeats: 'Ledge n’a pas pu lire les sièges de l’équipe : ils ne sont pas comparés.', someSeats: 'Ledge n’a pas pu lire tous les sièges de l’équipe : ceux qui manquent ne sont pas comparés.',
        roles: {
          list: 'Rôles de la spec', does: 'Ce qu’il fait', context: 'Contexte', skills: 'Compétences', params: 'Paramètres', back: 'Retour', loading: 'Lecture des rôles…',
          unknown: 'Ce rôle n’est pas dans la bibliothèque d’OpenRig : Ledge ne peut pas le montrer.', copy: 'D’après la copie de la bibliothèque d’OpenRig, qui peut différer : ',
          shared: 'Il ne tient aucun siège : d’autres rôles reprennent ses ressources.', detailFailed: 'Ledge n’a pas pu lire ce rôle.', failed: 'Ledge n’a pas pu lire les rôles de cette machine.',
          daemon_stopped: 'Les rôles viennent de la bibliothèque d’OpenRig, illisible tant qu’il est arrêté.', not_installed: 'Les rôles viennent de la bibliothèque d’OpenRig, qui n’est pas installé sur cette machine.'
        },
        agent: { open: 'Ouvrir la page du rôle', where: 'Où il sert', nowhere: 'Aucune équipe connue ne l’utilise.', several: 'Plusieurs rôles portent ce nom, et Ledge ne sait pas lequel est dans ce fichier :' },
        chosen: (what: string) => `Choisi au lancement, non comparé pour toute l’équipe : ${what}.`, choices: { model: 'les modèles', access: 'les accès', seats: 'le nombre de sièges' },
        members: (n: number) => plural(n, '1 membre', `${n} membres`), noMember: 'Cette spec ne décrit aucun membre.', role: 'Rôle', model: 'Modèle', access: 'Accès', byDefault: 'par défaut',
        check: {
          run: 'Vérifier', again: 'Revérifier', running: 'Vérification en cours…',
          ready: 'Prête à lancer.', at: (when: string) => `Vérifiée ${when}.`, refused: 'OpenRig refuse cette spec.', errors: (n: number) => plural(n, '1 erreur.', `${n} erreurs.`),
          stale: 'À revérifier.', staleText: (when: string) => `Le fichier a changé depuis la vérification faite ${when}.`, never: 'Pas encore vérifiée.', failed: 'La vérification n’a pas abouti.', off: 'OpenRig doit tourner pour la vérifier.',
          title: 'Contrôles', valid: 'Spec valide', stages: { resolve_spec: 'Spec lue par OpenRig', preflight: 'Contrôles avant lancement', resolve_packages: 'Paquets trouvés', verify_runtimes: 'Outils des agents', probe_requirements: 'Programmes requis', build_install_plan: 'Plan d’installation' } as Record<string, string>,
          /** Read aloud before each line, in place of its mark. */ ok: 'réussi : ', bad: 'échoué : ', info: 'à savoir : ',
          unchecked: (why: string) => `OpenRig n’a pas pu valider le fichier : ${why}`,
          what: 'Ce qui serait lancé', seats: 'Sièges', groups: 'Groupes', folder: 'Dossier', know: 'À savoir', runs: 'ce rig tourne déjà',
          folders: (n: number) => `ses membres ont ${n} dossiers différents : un lancement depuis Ledge les met tous dans celui-ci`,
          why: { failed: 'OpenRig n’a pas donné de réponse lisible.', timeout: 'OpenRig n’a pas répondu à temps.', spec_not_found: 'Cette spec n’est plus dans la liste.', unknown_spec: 'Cette spec n’est plus dans la liste.', spec_changed: 'Le fichier a changé entre-temps.', cwd_missing: 'Le dossier de l’équipe n’existe pas sur cette machine.', bad_name: 'Son nom ne peut pas être celui d’une équipe.' } as Record<string, string>
        }
      },
      /** #164: the windows of « Spécifications » (docs/mockups/ledge-openrig-screens-complete.html, `spec-aligner`, `-dupliquer`, `-nouvelle`,
       *  `-lancer`, `-retirer`). `errors`: by the code the machine answers; `other`: a code that nothing here knows. */
      specActions: {
        add: '+ Nouvelle', duplicate: 'Dupliquer…', launch: 'Lancer…', align: 'Aligner…', more: 'Autres actions', remove: 'Retirer…', cancel: 'Annuler',
        other: 'OpenRig n’a pas pu le faire. Rien d’autre n’a été dit.', needsOpenrig: 'OpenRig doit tourner sur cette machine.', refusedSpec: 'OpenRig refuse cette spec : corrige d’abord ses erreurs.',
        name: 'Nom', goesTo: 'La copie va dans', taken: 'Ce nom est déjà pris.', reserved: 'Ce nom est réservé.',
        errors: {
          timeout: 'Ledge n’a pas reçu de réponse à temps. Réessaie.',
          offline: 'Cette machine est hors ligne : rien n’a été fait.', outdated: 'Le Ledge de cette machine est trop ancien.', busy: 'Une autre action OpenRig est en cours sur cette machine. Réessaie quand elle est finie.',
          daemon_stopped: 'OpenRig est arrêté sur cette machine : démarre-le d’abord.', not_installed: 'OpenRig n’est pas installé sur cette machine.', unknown_spec: 'Cette spec n’est plus dans la liste.',
          not_a_rig_spec: 'Ce fichier ne décrit aucune équipe.', not_read: 'Le dossier de cette spec ne répond pas. Rien n’a été fait.', cancelled: 'L’écran a changé avant la réponse : regarde l’équipe avant de recommencer.'
        } as Record<string, string>,
        alignment: {
          title: (rig: string) => `Aligner ${rig} sur sa spec`,
          model: (who: string, model: string) => `${who} repasse sur ${model}`, modelWhen: 'À sa prochaine reprise. Rien n’est interrompu.',
          access: (who: string, access: string) => `${who} repasse en accès ${access}`, accessDefault: (who: string) => `${who} reprend l’accès par défaut`,
          accessWhen: (access: string) => `Il tourne en ${access}. À sa prochaine reprise.`, accessWhenDefault: 'Il tourne avec l’accès par défaut. À sa prochaine reprise.',
          missing: (who: string) => `${who} rejoint l’équipe`, missingWhen: (from: string) => `Un siège neuf, copié de ${from}. Les autres continuent.`,
          missingCannot: 'Ledge ajoute un siège en copiant un autre du même rôle, et cette équipe n’en a aucun.',
          extra: (who: string) => `${who} quitte l’équipe`, extraWhen: 'Il s’arrête et sa conversation avec lui. Ses tâches ouvertes changent de siège.', working: 'Il travaille en ce moment.',
          extraOrder: (seat: string) => `OpenRig retire d’abord le dernier siège d’un rôle : ici ${seat}.`, unread: 'Ledge n’a pas pu lire tous les sièges de l’équipe : il n’en ajoute ni n’en retire.',
          never: 'Un siège en trop ou absent apparaît aussi ici, jamais coché d’avance.', keep: 'Pour garder ce qui tourne, modifie plutôt la spec.',
          origin: (rig: string) => `Ledge ne sait pas de quel fichier vient l’équipe ${rig}.`, confirm: 'C’est bien ce fichier :',
          fallback: 'Qui reprend leurs tâches ouvertes ?', choose: 'Choisir un siège…', toCoordinator: 'Leurs tâches ouvertes passent au coordinateur.',
          go: (n: number) => (n > 1 ? `Aligner ${n} écarts` : n === 1 ? 'Aligner 1 écart' : 'Aligner'), going: 'En cours…', done: 'fait',
          aligned: 'L’équipe est alignée.', rerouted: (n: number, to: string) => (n > 1 ? `${n} tâches sont passées à ${to}.` : `1 tâche est passée à ${to}.`),
          partly: (n: number) => (n > 1 ? `${n} écarts ont été alignés avant l’arrêt.` : '1 écart a été aligné avant l’arrêt.'),
          reopen: 'Une partie est peut-être faite : ferme cette fenêtre et regarde à nouveau les écarts.',
          errors: {
            no_fallback: 'Aucun siège en marche ne peut reprendre les tâches ouvertes : rien n’a été retiré.', openrig_too_old: 'Cet OpenRig ne sait pas faire passer les tâches d’un siège à un autre : mets-le à jour pour retirer un siège.',
            changed: 'L’équipe a changé entre-temps. Ferme cette fenêtre et regarde à nouveau ses écarts.', remove_unconfirmed: 'L’équipe a changé entre-temps. Ferme cette fenêtre et regarde à nouveau ses écarts.', uncertain: 'La réponse n’est pas arrivée : regarde l’équipe avant de recommencer.', not_added: 'OpenRig n’a ajouté aucun siège.'
          } as Record<string, string>
        },
        copy: {
          title: (name: string) => `Dupliquer ${name}`, /** Text and code alternating (odd parts are code). */ what: (file: string): readonly string[] => ['Copie ', file, ', les rôles et leurs fichiers. La spec d’origine ne change pas.'],
          whatRole: 'Copie le rôle et ses fichiers. Le rôle d’origine ne change pas.',
          go: 'Dupliquer', goOpen: (editor: string) => `Dupliquer et ouvrir dans ${editor}`, going: 'Copie en cours…',
          done: 'La copie est dans', depends: 'Elle dépend encore de ces chemins, hors de son dossier :', keep: 'Garde-les en place, ou change-les dans la copie.',
          errors: {
            exists: 'Une spec ou un dossier porte déjà ce nom sur cette machine.', invalid_name: 'OpenRig n’accepte pas ce nom pour une spec.', unreadable: 'Ledge ne peut pas lire cette spec : elle ne peut pas être copiée.',
            unknown_role: 'Ce rôle n’est plus dans la liste.', source_missing: 'Le fichier de ce rôle est introuvable.',
            link: 'Son dossier contient un lien ou un fichier spécial : Ledge ne le copie pas.', too_large: 'Son dossier est trop gros : 5 Mo et 500 fichiers au plus.', needs_files: 'Elle utilise des fichiers posés à côté d’elle dans la bibliothèque : Ledge ne sait pas lesquels copier.',
            uncertain: 'La réponse n’est pas arrivée : la copie est peut-être faite, regarde la liste avant de recommencer.', failed: 'La copie n’a pas abouti. Rien n’a été gardé.'
          } as Record<string, string>
        },
        fresh: {
          title: 'Nouvelle spec', how: 'Comment commencer', from: 'Partir d’une spec', fromText: 'Tu choisis la spec à copier, puis tu l’ouvres dans ton éditeur.', which: 'Spec à copier', none: 'Aucune spec à copier sur cette machine.',
          small: 'Partir d’une petite équipe', smallText: (members: string) => (members ? `La spec starter d’OpenRig, à compléter : ${members}.` : 'La spec starter d’OpenRig, à compléter.'),
          ask: 'Décrire l’équipe à Ledge', askText: 'Le coordinateur propose une équipe dans son fil. Rien ne démarre sans ton accord.', want: 'Ce que tu veux',
          go: 'Créer', send: 'Envoyer à Ledge', sending: 'Envoi…', sent: 'Ledge prépare une équipe dans son fil.',
          errors: {
            no_operator: 'Aucun coordinateur ne reçoit les demandes sur cette machine.', openrig_stopped: 'OpenRig est arrêté sur cette machine : démarre-le d’abord.', unreachable: 'OpenRig ne répond pas. La demande n’est pas partie.',
            uncertain: 'La demande est peut-être partie : regarde le fil de Ledge avant de la renvoyer.', refused: 'OpenRig a refusé la demande.', offline: 'Cette machine est hors ligne.', outdated: 'Le Ledge de cette machine est trop ancien.'
          } as Record<string, string>
        },
        start: {
          title: (name: string) => `Lancer ${name}`, running: (rig: string, machine: string) => `${rig} tourne déjà sur ${machine}.`, see: 'Voir le rig',
          stopped: (rig: string, machine: string) => `L’équipe ${rig} existe déjà sur ${machine}, arrêtée.`, resume: 'Reprendre cette équipe', resuming: 'Reprise en cours…', resumed: (rig: string) => `L’équipe ${rig} a repris.`,
          copyName: 'Lancer une copie sous le nom', name: 'Nom', folder: 'Dossier', seats: (n: number, parts: string) => `${n > 1 ? `${n} sièges` : `${n} siège`} : ${parts}.`,
          folders: (n: number) => `Ses membres ont ${n} dossiers différents : un lancement depuis Ledge les met tous dans celui-ci.`, checkAgain: 'Revérifier'
        },
        removal: {
          title: (name: string) => `Retirer ${name} ?`, leaves: 'La spec quitte la bibliothèque d’OpenRig, qui supprime son fichier. Ledge en garde le texte dans',
          stays: 'Le reste de son dossier ne bouge pas, et son nom reste pris :', runs: (rig: string) => `Le rig ${rig} tourne avec elle : il continue.`, sameName: (rig: string) => `Un rig du même nom tourne : ${rig}.`, noRig: 'Aucun rig ne tourne avec elle.',
          gone: 'La spec est retirée.', go: 'Retirer', going: 'Retrait en cours…', done: 'La spec est retirée. Son texte est dans', mayStill: 'OpenRig n’a pas répondu à temps et peut encore supprimer le fichier. Une copie du texte est dans',
          errors: {
            not_yours: 'Cette spec n’est pas dans ton dossier de specs : Ledge ne la retire pas.', not_listed: 'OpenRig ne connaît pas cette spec : il n’a rien à retirer.', changed: 'Le fichier a changé entre-temps : relis la spec avant de la retirer.',
            uncertain: 'La réponse n’est pas arrivée : regarde la liste avant de recommencer.', failed: 'La spec n’a pas pu être retirée.'
          } as Record<string, string>
        }
      },
      /** #164: « Infrastructure » (docs/mockups/ledge-openrig-screens-complete.html, screen `infra`). */
      infra: {
        journal: {
          title: 'Journal', tabs: 'Que lire', openrig: 'OpenRig', commands: 'Commandes de Ledge', refresh: 'Actualiser',
          missing: 'Aucun journal sur cette machine.', empty: 'Le journal est vide.'
        },
        report: {
          title: 'Copier le rapport', note: 'Sans jeton, sans contenu de message, sans chemin personnel.',
          /** The report's lines: facts only, never a name, a path or anything OpenRig wrote. */
          lines: {
            unknown: 'inconnu',
            versions: (ledge: string, openrig: string, node: string) => `Ledge ${ledge} · OpenRig ${openrig} · Node ${node}`, notInstalled: 'pas installé',
            machine: (what: string) => `Machine : ${what}`, systemd: 'systemd utilisateur', systems: { wsl2: 'WSL2', linux: 'Linux', macos: 'macOS', windows: 'Windows' } as Record<string, string>,
            supervision: (what: string) => `Supervision : ${what}`, stopped: 'OpenRig arrêté', session: 'hors de son service', inLedge: ' (dépend de Ledge)', notFound: 'processus non trouvé',
            tmuxInLedge: 'tmux des sièges : dépend de Ledge', tmuxUnknown: 'tmux des sièges : inconnu',
            front: (coordinator: string, gateway: string) => `Coordinateur : ${coordinator} · Passerelle : ${gateway}`,
            coordinator: { ready: 'prêt', starting: 'démarre', stopped: 'arrêté', unknown: 'inconnu', none: 'aucun' } as Record<'ready' | 'starting' | 'stopped' | 'unknown' | 'none', string>,
            kernel: (state: string) => `kernel (${state})`,
            gateway: { ready: 'branchée', not_set_up: 'non branchée', needs_restart: 'à redémarrer', openrig_too_old: 'OpenRig trop ancien', unreachable: 'injoignable' } as Record<string, string>, waiting: 'en attente',
            rigs: (what: string) => `Rigs : ${what}`, running: (rigs: number, seats: number) => `${rigs} en marche, ${seats} ${plural(seats, 'siège', 'sièges')}`,
            health: (what: string) => `Santé : ${what}`, healthUnknown: 'inconnue', none: 'rien à signaler', partial: 'lecture incomplète',
            remarks: (n: number) => plural(n, '1 remarque', `${n} remarques`), toCheck: (n: number) => `${n} à vérifier`,
            stuck: (n: number) => plural(n, '1 siège bloqué', `${n} sièges bloqués`), stalled: (n: number) => plural(n, '1 tâche sans activité', `${n} tâches sans activité`), otherDetector: 'autre',
            offlineUnread: 'Machine hors ligne', offline: (when: string) => `Machine hors ligne : dernière lecture ${when}`, lastRead: (when: string) => `Dernière lecture : ${when}`
          }
        },
        copy: 'Copier', copied: 'Copié', refused: 'Le presse-papiers a refusé la copie.',
        points: (n: number) => plural(n, '1 point à régler', `${n} points à régler`),
        /** Says the menu's red or amber dot. */ toSettle: 'à régler',
        retry: 'Réessayer',
        /** A moment as the cards write it: today, yesterday, or its day. */
        at: (time: string) => `à ${time}`, yesterday: (time: string) => `hier à ${time}`, onDay: (day: string, time: string) => `le ${day} à ${time}`,
        ago: (d: string) => `il y a ${d}`, underMinute: 'moins d’une minute', minutes: (n: number) => `${n} min`, hours: (h: number, min: string) => `${h} h ${min}`, days: (d: number, h: number) => `${d} j ${h} h`,
        offlineTitle: (machine: string) => `${machine} est hors ligne.`,
        offlineRead: (when: string) => `Dernière lecture ${when} ; les boutons reviennent avec la connexion.`, offlineUnread: 'Les boutons reviennent avec la connexion.',
        oldRead: (when: string) => `Dernière lecture ${when} ; nouvelle lecture en cours.`,
        failedTitle: (machine: string) => `Ledge n’a pas pu relire OpenRig sur ${machine}.`,
        failedRead: (when: string) => `Ce qui suit date de la dernière lecture, ${when}.`, failedUnread: 'Aucune lecture n’a encore abouti.',
        outdatedTitle: (machine: string) => `Le Ledge de ${machine} est trop ancien`, outdatedText: 'pour la supervision, la santé et l’usage. Mets-le à jour pour les voir.',
        absentTitle: (machine: string) => `OpenRig n’est pas installé sur ${machine}`, absentText: 'Ledge peut y lancer des agents sans lui. OpenRig sert aux équipes.',
        /** A part's own state, for any card. */
        offline: 'hors ligne', unknown: 'inconnu', reading: 'Lecture…', unread: 'Ledge n’a pas pu lire cette partie.', partial: 'Lecture incomplète : une partie n’a pas pu être lue.', starting: 'démarre',
        afterStart: 'OpenRig démarre : à lire dans un instant.',
        /** What a stop or restart of the daemon interrupts; `wakes`: how many are planned and when the next one is, when known. */
        cuts: (wakes: string | null): readonly string[] => ['les tâches envoyées d’un siège à l’autre', `les réveils prévus${wakes ? ` (${wakes})` : ''}`, 'les demandes qui arrivent dans « À toi »'],
        cutWakes: (n: number, when: string) => (n > 1 ? `${n}, le prochain ${when}` : `1, ${when}`),
        supervision: {
          title: 'Supervision', inLedge: 'dépend de Ledge', apart: 'indépendant de Ledge', ready: 'service prêt', noService: 'sans service', check: 'à vérifier',
          /** The drawing's words, each after its unit. */
          pid: (pid: number) => ` (pid ${pid})`, stopped: 'arrêté', outside: 'hors de Ledge', session: 'hors de son service', noSeats: 'aucun siège', seats: (n: number) => (n > 1 ? `tmux des ${n} sièges` : 'tmux du siège'), seatsOf: 'tmux des sièges', ledgeAlone: 'Ledge seul', notFound: 'processus non trouvé', astray: '← lancé hors de son service',
          apartText: 'Redémarrer ou mettre à jour Ledge ne touche pas à OpenRig.',
          ledgeText: 'Un redémarrage de Ledge arrêterait OpenRig. Le réparer demande de redémarrer OpenRig une fois ; les sièges continuent dans tmux.',
          tmuxText: 'Le tmux des sièges dépend de Ledge : redémarrer Ledge arrêterait tous les sièges. Redémarrer OpenRig ne le répare pas.',
          sessionText: 'OpenRig a été lancé hors de son service. Redémarrer ou mettre à jour Ledge n’y touche pas.',
          unknownText: 'Ledge n’a pas pu voir ce qui fait tourner OpenRig.', tmuxUnknown: 'Ledge n’a pas pu voir de quoi dépend le tmux des sièges.',
          /** Text and code alternating (odd parts are code). */
          setup: ['Le service d’OpenRig n’est pas installé : ', 'ledge setup', ' le fait démarrer avec la machine.'] as readonly string[],
          repair: 'Réparer et redémarrer OpenRig…'
        },
        daemon: {
          title: 'Daemon', running: 'en marche', version: 'Version', address: 'Adresse', since: 'Depuis', lag: 'Réactivité', node: 'Node', supported: (v: string) => `${v} · pris en charge`, ms: (n: number) => (n < 1 ? '< 1 ms' : `${Math.round(n)} ms`),
          restart: 'Redémarrer…', stop: 'Arrêter…', silent: 'OpenRig n’a pas répondu à cette lecture.',
          stoppedTitle: 'OpenRig est arrêté', relaunch: 'Au démarrage, Ledge relance les rigs qui tournaient.', noRelaunch: 'Au démarrage, les rigs restent arrêtés : c’est ton choix dans les réglages OpenRig.', start: 'Démarrer OpenRig', startBare: 'Démarrer sans les rigs'
        },
        coordinator: {
          title: 'Coordinateur', ready: 'prêt', stopped: 'arrêté', agent: 'Agent', address: 'Adresse', model: 'Modèle', kernel: 'Kernel', replaced: 'arrêté, remplacé', kernelRuns: 'en marche', none: 'Ni coordinateur ni kernel sur cette machine.',
          open: 'Ouvrir son fil', restart: 'Relancer…', start: 'Démarrer', back: 'Revenir au kernel…'
        },
        /** #164, lot 2: OpenRig's update and backups (`infra-maj*`, `infra-sauvegardes`). `from` and `to` are versions. */
        updates: {
          title: 'Mises à jour et sauvegardes', newTitle: 'Mise à jour d’OpenRig',
          available: (v: string) => `${v} disponible`, current: 'à jour', unchecked: 'non vérifié', running: 'en cours', attention: 'à régler',
          version: 'OpenRig', checked: 'Vérifié', backup: 'Sauvegarde', room: 'Place prise', beforeStop: 'avant l’arrêt', never: 'jamais', none: 'aucune',
          backups: (n: number) => (n === 0 ? 'aucune sauvegarde' : plural(n, '1 sauvegarde', `${n} sauvegardes`)),
          sizes: { kb: 'ko', mb: 'Mo', gb: 'Go' }, seconds: (s: number) => `${s} s`, minutes: (m: number, s: string) => `${m} min ${s}`,
          offer: (from: string) => `Tu as la ${from}. Ledge sauvegarde la base, installe et redémarre, sur ton accord.`,
          noAnswer: 'Le registre npm n’a pas répondu : la version n’est pas vérifiée.',
          check: 'Vérifier', checking: 'Vérification…', open: 'Sauvegardes…', update: 'Mettre à jour…', news: 'Nouveautés', detail: 'Voir le détail', steps: 'Voir les étapes', journal: 'Voir le journal',
          /** What an action answered, when it did not begin. */
          said: {
            refused: 'Ledge n’a rien fait : l’état d’OpenRig a changé entre-temps.', no_space: 'Ledge n’a rien fait : il n’y a plus de place sur le disque.',
            failed: 'Ledge n’a pas pu le faire.', unsure: 'Ledge n’a pas eu la réponse : c’est peut-être fait. Il relit l’état avant de te le proposer de nouveau.', timeout: 'Ledge n’a pas eu la réponse à temps.'
          },
          offline: (machine: string) => `${machine} est hors ligne : ce qui s’affiche est la dernière lecture.`,
          /** Why Ledge cannot update this OpenRig; a command follows those that end with « : ». */
          refused: {
            not_npm: 'Ledge ne peut pas mettre à jour cet OpenRig : npm ne l’a pas installé. Lance toi-même cette commande :',
            not_writable: 'Ledge ne peut pas mettre à jour OpenRig : le dossier de npm est protégé en écriture. Lance toi-même cette commande :',
            unit_outdated: 'Le service d’OpenRig date d’un ancien Ledge : il pourrait démarrer OpenRig au milieu de la mise à jour. Lance cette commande, puis vérifie de nouveau :',
            other_install: 'L’OpenRig qui tourne n’est pas celui de la commande rig. Arrête-le, puis vérifie de nouveau.',
            no_database: 'Ledge ne trouve pas la base d’OpenRig, et ne met rien à jour sans la sauvegarder.',
            no_space: 'Il faut 500 Mo libres pour mettre à jour. Libère de la place, puis vérifie de nouveau.',
            not_installed: 'OpenRig n’est pas installé.'
          } as Record<string, string>,
          refusedOther: 'Ledge ne peut pas mettre à jour cet OpenRig pour l’instant.',
          confirm: {
            title: (machine: string) => `Mettre à jour OpenRig sur ${machine} ?`,
            text: (from: string, to: string) => `De la ${from} à la ${to}. OpenRig est arrêté environ une minute.`,
            stopped: (from: string, to: string) => `De la ${from} à la ${to}. OpenRig est déjà arrêté ; la mise à jour le démarre.`,
            seats: (n: number, working: number) => `${plural(n, 'Le siège continue', `Les ${n} sièges continuent`)} dans tmux ; ${working === 0 ? 'aucun ne travaille' : plural(working, '1 travaille', `${working} travaillent`)} en ce moment.`,
            cut: 'Rien ne passe d’un siège à l’autre pendant l’arrêt.',
            base: 'La nouvelle version peut convertir la base : la sauvegarde sert à revenir en arrière.',
            go: 'Mettre à jour', cancel: 'Annuler', gone: 'Cette version n’est plus proposée.'
          },
          /** Each step before, during and after, and when it failed. The install's `wait` ends with the package's name. */
          step: {
            prepare: { wait: (v: string) => `Télécharger et essayer la ${v}`, run: (v: string) => `Téléchargement et essai de la ${v}…`, done: (v: string) => `${v} téléchargée et essayée`, fail: (v: string) => `Téléchargement et essai de la ${v}` },
            stop: { wait: () => 'Arrêter OpenRig', run: () => 'Arrêt d’OpenRig…', done: () => 'OpenRig arrêté', fail: () => 'Arrêt d’OpenRig' },
            backup: { wait: () => 'Sauvegarder la base', run: () => 'Sauvegarde de la base…', done: () => 'Base sauvegardée', fail: () => 'Sauvegarde de la base' },
            install: { wait: () => 'Installer ', run: (v: string) => `Installation de la ${v}…`, done: (v: string) => `${v} installée`, fail: (v: string) => `Installation de la ${v}` },
            start: { wait: () => 'Redémarrer et vérifier', run: () => 'Redémarrage et vérification…', done: (v: string) => `OpenRig ${v} redémarré`, fail: () => 'Démarrage' }
          } as Record<string, Record<'wait' | 'run' | 'done' | 'fail', (v: string) => string>>,
          marks: { w: 'à faire', r: 'en cours', d: 'fait', k: 'échec' } as Record<'w' | 'r' | 'd' | 'k', string>,
          restarted: (v: string) => `OpenRig ${v} relancé`,
          silent: 'aucune réponse après 4 min', noReply: 'aucune réponse', died: (time: string) => `s’est arrêté au bout de ${time}`, npmNetwork: 'npm : réseau injoignable', npmSpace: 'npm : plus de place sur le disque',
          goesOn: 'En cours…', unknownPhase: 'Le Ledge de cette machine est plus récent : son étape n’est pas connue ici.',
          follow: 'Tu peux fermer cette fenêtre : la carte de l’écran Infrastructure continue de suivre.', background: 'Continuer en arrière-plan',
          failedTitle: 'La mise à jour n’a pas abouti', lastFailed: (to: string) => `La mise à jour vers la ${to} n’a pas abouti.`, retry: 'Réessayer',
          unchanged: (from: string) => `Rien n’a changé : OpenRig tourne en ${from} et ta base est intacte.`,
          unchangedOff: (from: string) => `Rien n’a changé : OpenRig est arrêté, en ${from}, et ta base est intacte.`,
          unchangedSilent: (from: string) => `Rien n’a changé : OpenRig est en ${from}, mais ne répond pas. Ta base est intacte.`,
          byHand: (v: string) => `Une autre version d’OpenRig a été installée entre-temps : la ${v}. Ledge n’y touche pas.`, byHandUnknown: 'Une autre version d’OpenRig a été installée entre-temps. Ledge n’y touche pas.',
          unreadEnded: 'Ledge n’a pas pu relire où en était la dernière mise à jour.',
          now: { running: 'OpenRig tourne : il n’y a rien à faire.', stopped: 'OpenRig est arrêté : démarre-le depuis la carte du daemon.', silent: 'OpenRig ne répond pas : lis le journal.' },
          /** Why it stopped, by the run's reason, then by the backup's own. */
          why: {
            no_database: 'Ledge n’a pas trouvé la base d’OpenRig : il n’a rien arrêté.',
            started_meanwhile: 'Un siège ou un terminal a relancé OpenRig pendant la mise à jour. Attends que plus rien ne le relance, puis réessaie.',
            interrupted: 'Ledge s’est arrêté pendant la mise à jour.', failed: 'Ledge n’a pas pu aller au bout.'
          } as Record<string, string>,
          whyBackup: {
            no_space: 'Il n’y a pas assez de place sur le disque pour la sauvegarde. Libère de la place, puis réessaie.',
            not_whole: 'La copie de la base n’était pas complète : Ledge l’a jetée. Réessaie.',
            changing: 'Un fichier d’OpenRig a changé pendant chaque copie. Réessaie dans un moment.',
            no_database: 'Ledge n’a pas trouvé la base d’OpenRig.'
          } as Record<string, string>,
          whyBackupOther: 'La sauvegarde n’a pas pu être faite.',
          notStopped: (pid: string) => `OpenRig ne s’est pas arrêté${pid} : Ledge n’a rien installé. Arrête-le, puis réessaie.`,
          startTitle: (to: string) => `OpenRig ${to} ne démarre pas`, unfinishedTitle: 'La mise à jour n’est pas finie',
          back: (from: string, at: string) => `La base a pu être convertie. Revenir à la ${from} remet la base sauvegardée${at}. Ce qu’OpenRig a écrit depuis serait perdu ; la base actuelle est gardée à côté.`,
          seatsGoOn: 'Les sièges continuent dans tmux.', comeBack: (from: string) => `Revenir à ${from}…`, retryStart: 'Réessayer le démarrage',
          answers: (to: string) => `OpenRig ${to} répond maintenant : Ledge termine la mise à jour.`,
          stillThere: (pid: string) => `OpenRig ne s’est pas arrêté${pid}. Arrête-le, puis recommence.`,
          /** A return, or the package's, that did not go through; then its cause. */
          notReturned: 'Le retour n’a pas pu se faire', notPutBack: (from: string) => `Ledge n’a pas pu remettre la ${from} en place`,
          causes: { no_space: ' : il n’y a plus assez de place sur le disque. Libère de la place, puis recommence.', not_writable: ' : un dossier est protégé en écriture. Rends-le modifiable, puis recommence.', not_found: ' : la sauvegarde n’est plus là. Remets-la à sa place, puis recommence.' } as Record<string, string>,
          causeOther: '.',
          halfTitle: (from: string) => `Le retour à la ${from} n’est pas terminé`, half: (from: string) => `OpenRig reste arrêté tant que le retour à la ${from} n’est pas terminé.`, halfUp: (from: string) => `Ledge ne relance pas OpenRig tant que le retour à la ${from} n’est pas terminé.`, finishReturn: 'Terminer le retour',
          stopping: 'Ledge finit d’arrêter la nouvelle version ; les choix s’afficheront ensuite.',
          ask: {
            title: (from: string) => `Revenir à OpenRig ${from} ?`,
            text: (at: string) => `La base sauvegardée${at} est remise, avec Studio et les plugins. Ce qu’OpenRig a écrit depuis est gardé à côté, dans « Sauvegardes », mais n’est plus utilisé.`,
            skills: (to: string) => `Les skills que la ${to} a installés pour tes agents restent dans leur nouvelle version.`, go: (from: string) => `Revenir à ${from}`
          },
          returningTitle: (from: string) => `Retour à OpenRig ${from}`, returning: (from: string) => `Remise de la ${from} et de la base sauvegardée…`,
          returnedTitle: (from: string) => `OpenRig est revenu à la ${from}`, onBackup: (v: string, at: string) => `OpenRig tourne en ${v}, avec la base sauvegardée${at}.`, onBackupOff: (v: string, at: string) => `OpenRig est arrêté, en ${v}, avec la base sauvegardée${at}.`,
          onBackupSilent: (v: string, at: string) => `OpenRig est en ${v}, avec la base sauvegardée${at}, mais ne répond pas.`, dataBack: (at: string) => `La base sauvegardée${at} a été remise.`,
          sinceKept: (day: string | null) => `Ce qu’OpenRig avait écrit depuis est gardé dans « Sauvegardes »${day ? `, à la date du ${day}` : ''}.`,
          byHandKept: 'Pour réparer à la main, dans le dossier des sauvegardes d’OpenRig :', keptBackup: 'la base d’avant : ', keptAside: 'ce que le retour a mis de côté : ',
          doneTitle: (to: string) => `OpenRig ${to} est installé`, done: 'La sauvegarde faite avant reste dans « Sauvegardes ».',
          rigsNotBack: (v: string) => `OpenRig ${v} tourne. Certaines équipes ne sont peut-être pas encore revenues : vérifie-les dans Topologie.`,
          stuckTitle: 'OpenRig est arrêté', silentTitle: 'OpenRig ne répond pas', stuck: (from: string) => `La ${from} ne répond pas non plus. Ledge n’essaie plus rien : lis le journal, puis démarre OpenRig depuis la carte du daemon.`,
          repair: 'Cette commande réinstalle OpenRig ; démarre-le ensuite :',
          npmRunning: 'npm travaille encore sur OpenRig : Ledge n’y touche pas. Il regarde de nouveau toutes les 30 secondes et reprend seul quand npm a fini ; il ne relance pas OpenRig avant.',
          unreadTitle: 'Mise à jour illisible',
          unread: {
            no_package: 'Ledge n’a pas pu relire où en était la mise à jour, et OpenRig n’est plus installé en entier. Réinstalle-le ; Ledge reprend seul dès qu’il est là.',
            no_database: 'Ledge n’a pas pu relire où en était la mise à jour, et la base d’OpenRig n’est plus à sa place. Remets-la à la main depuis une sauvegarde ; Ledge reprend seul dès qu’elle est là.',
            whole: 'Ledge n’a pas pu relire où en était la mise à jour. OpenRig est entier.',
            retrying: 'Ledge n’arrive pas à relire où en est la mise à jour. Il réessaie seul, et ne touche à rien en attendant.'
          },
          list: {
            title: 'Sauvegardes de la base', at: (day: string, time: string) => `${day}, ${time}`,
            before: (v: string) => `avant la ${v}`, made: (v: string) => `faite en ${v}`, asked: 'faite par Ledge', hand: 'faite à la main', aside: 'mise de côté par un retour',
            folder: 'Ouvrir le dossier', folderTip: 'Un terminal s’ouvre dans le dossier.', noFolder: 'Cette sauvegarde n’est plus là.', notOpened: (path: string) => `Le terminal ne s’est pas ouvert. Le dossier : ${path}`,
            remove: 'Supprimer…', removeAsk: 'Supprimer cette sauvegarde ? Elle ne pourra pas être retrouvée.', removeGo: 'Supprimer', cancel: 'Annuler', kept: 'Gardée : une mise à jour non terminée en a besoin.',
            note: 'Ledge ne supprime jamais une sauvegarde seul. Une copie faite pendant qu’OpenRig tourne reste cohérente.', former: (size: string) => `L’ancienne version d’OpenRig, gardée pour revenir en arrière, prend ${size}.`,
            now: 'Sauvegarder maintenant', making: 'Sauvegarde en cours…', done: 'Sauvegarde faite.', empty: 'Aucune sauvegarde pour l’instant.'
          },
          setting: { row: 'Mises à jour d’OpenRig', notify: 'Me signaler une nouvelle version', hint: 'Ledge n’installe rien sans ton accord.', failed: 'Non enregistré.' }
        },
        gateway: { title: 'Passerelle', ready: 'branchée', waiting: 'en attente', person: 'Personne', isDefault: 'ledge · par défaut', last: 'Dernier événement', beforeStop: 'avant l’arrêt', none: 'aucun' },
        tmux: { title: 'tmux', sessions: (n: number) => plural(n, '1 session', `${n} sessions`), none: 'aucune session', degraded: 'dégradé', openrig: 'OpenRig', reachable: 'joignable', degradedText: 'OpenRig joint mal ses terminaux', ledge: 'Ledge', apart: ', séparé' },
        machines: { title: 'Machines', reachable: (n: number, all: number) => `${n} sur ${all} ${plural(n, 'joignable', 'joignables')}`, shown: 'affichée', offline: 'hors ligne', outdated: 'connecté · Ledge à mettre à jour', add: 'Ajouter une machine…' },
        health: {
          title: 'Santé', unknown: 'inconnue', none: 'rien à signaler', remarks: (n: number) => plural(n, '1 remarque', `${n} remarques`), toWatch: 'à surveiller', toCheck: (n: number) => `${n} à vérifier`,
          stuck: 'Sièges bloqués', wakes: 'Réveils prévus', stalled: 'Tâches sans activité', next: (n: number, who: string | null, when: string) => `${n} · ${who ? `${who} ` : ''}${when}`, detail: 'Voir le détail',
          list: 'Remarques', listCheck: 'À vérifier', empty: 'Rien à signaler.', of: (seat: string, what: string) => `${seat} : ${what}`,
          /** OpenRig's detectors, by id; another one reads `otherDetector`. */
          detectors: {
            'context.pressure': 'contexte presque plein', 'process.ceremony-amplification': 'beaucoup d’échanges pour peu d’avancée', 'process.review-carousel': 'relectures répétées sans changement',
            'process.redundant-wake-storm': 'réveils répétés pour la même action', 'governance.stale-directive': 'consigne dépassée', 'governance.scope-admission-drift': 'travail lancé sans l’accord de sa mission',
            'seat.saved-setting-mismatch': 'réglage enregistré différent de celui du siège'
          } as Record<string, string>,
          otherDetector: 'remarque d’OpenRig'
        },
        usage: { title: (hours: number) => `Usage, ${hours} heures`, off: 'OpenRig doit tourner pour le lire.', empty: 'Aucun jeton compté.', unit: 'En jetons.', unknown: (n: number) => plural(n, '1 siège sans mesure.', `${n} sièges sans mesure.`), millions: (n: string) => `${n} M`, thousands: (n: string) => `${n} k` }
      },
      /** #164: « Topologie » (docs/mockups/ledge-openrig-screens-complete.html, screen `topo`; its words differ where the design's §5 says so). */
      topology: {
        title: 'Topologie',
        count: (rigs: number, seats: number, tasks: number) => [`${rigs} ${plural(rigs, 'rig', 'rigs')}`, `${seats} ${plural(seats, 'siège', 'sièges')}`, ...(tasks ? [`${tasks} ${plural(tasks, 'tâche', 'tâches')} en vol`] : [])].join(' · '),
        /** `when` as `infra.at` writes it. */ readAt: (when: string) => `lue ${when}`,
        show: 'Ce que la carte montre', teams: 'Équipes', flows: 'Flux', map: 'Carte des équipes',
        legend: { leads: 'qui dirige qui', flows: 'tâches en vol', asks: 'te demande' },
        zoomOut: 'Réduire', zoomIn: 'Agrandir', fit: 'Ajuster',
        folded: 'replié', coordinator: 'coordinateur', ledge: 'Ledge', kernel: 'Kernel', kernelSeats: (n: number) => `${n} ${plural(n, 'siège', 'sièges')} système`, you: 'Toi',
        act: { work: 'Travaille', idle: 'Disponible', held: 'En pause', parked: 'Sans activité', ask: 'T’attend', bg: 'En arrière-plan', off: 'Arrêté', unknown: 'Inconnue' } as Record<'work' | 'idle' | 'held' | 'parked' | 'ask' | 'bg' | 'off' | 'unknown', string>,
        tasks: (n: number) => `${n} ${plural(n, 'tâche', 'tâches')}`,
        stopped: (machine: string) => `OpenRig est arrêté sur ${machine}.`, lastMap: 'Voici la dernière carte lue.', silent: (machine: string) => `OpenRig ne répond pas sur ${machine}.`,
        outdated: 'pour montrer les tâches et les liens. Mets-le à jour pour les voir.',
        empty: 'Aucune équipe pour l’instant', emptyText: 'Un rig est une équipe d’agents qui se passent le travail. Lance-en un depuis une spec : il apparaît ici.', viewSpecs: 'Voir les specs', launch: 'Lancer un rig…',
        close: 'Fermer le panneau',
        /** An agent's panel (`equipes`, `permission`, `kernel`). */
        waitsSince: (d: string) => `T’attend depuis ${d}`, reply: 'Répondre dans son fil',
        letGo: (d: string) => `Sans activité depuis ${d}`, letGoText: 'Il tient une tâche ouverte mais ne fait plus rien. Le réveiller lui renvoie sa tâche.', wake: 'Réveiller', woken: 'Réveil envoyé.', rowMoved: 'Sa tâche est close ou a changé de main entre-temps : rien n’a été envoyé.',
        /** A folded team's agents that need someone. */ waiting: (n: number) => `${n} ${plural(n, 't’attend', 't’attendent')}`, letGoCount: (n: number) => `${n} sans activité`,
        sameName: 'Deux rigs portent ce nom : OpenRig ne saurait pas lequel démarrer.',
        onHold: 'En pause', onHoldUntil: (time: string) => `En pause jusqu’à ${time}`, onHoldUntilDay: (day: string, time: string) => `En pause jusqu’au ${day} à ${time}`,
        inBackground: 'Disponible, une commande tourne', subagents: 'Disponible, des sous-agents travaillent', since: (d: string) => `, depuis ${d}.`,
        kernelHolds: 'Le kernel tient la place du coordinateur', kernelText: 'Ledge peut le remplacer par un seul agent.', replaceKernel: 'Remplacer le kernel…', kernelRig: 'rig kernel',
        terminal: 'Terminal', write: 'Écrire', capture: 'Capturer',
        activity: 'Activité', model: 'Modèle', savedModel: (m: string) => `${m} · enregistré`, modelNext: (m: string, next: string) => `${m} · au prochain démarrage : ${next}`, team: 'Équipe', context: 'Contexte',
        work: 'Travail qu’il tient', noWork: 'Aucune tâche ouverte.', noneOpen: 'aucune', mission: (title: string) => (title.startsWith('#') ? `mission ${title}` : `mission « ${title} »`), afterPrevious: 'après la précédente', handedAgo: (d: string) => `confiée il y a ${d}`, forNow: (d: string) => `depuis ${d}`,
        /** A task's state, then what keeps it. */
        state: { 'in-progress': 'En cours', pending: 'En attente', blocked: 'Bloquée' } as Record<string, string>, kind: { stalled: 'Sans activité', held: 'En pause', permission: 'Permission', question: 'Question' } as Record<'stalled' | 'held' | 'permission' | 'question', string>,
        manage: 'Gérer le siège', changeModel: 'Changer de modèle…', today: (m: string) => `aujourd’hui ${m}`, fresh: 'Relancer à neuf…', freshNote: 'conversation vide, il garde ses tâches',
        stop: 'Arrêter le siège…', stopNote: 'ses tâches changent de main', stopNone: 'il ne tient aucune tâche', startRig: 'Démarrer son rig…',
        /** A link's panel (`lien`). */
        arrow: (from: string, to: string) => `${from} → ${to}`, both: (a: string, b: string) => `${a} et ${b}`, inFlight: (n: number) => `${n} ${plural(n, 'tâche', 'tâches')} en vol`, opensCard: 'Un clic ouvre la carte dans Missions.',
        /** A team's panel (`rig`). */
        spec: 'Spec', permissions: 'Permissions', snapshot: 'Snapshot', tasksHeld: 'Tâches', open: (n: number, letGo: number) => `${n} ${plural(n, 'ouverte', 'ouvertes')}${letGo ? `, ${letGo} sans activité` : ''}`,
        restartRig: 'Relancer…', stopRig: 'Arrêter…', start: 'Démarrer', viewSpec: 'Voir la spec', openRig: 'Ouvrir l’onglet Rig', rigNote: 'L’onglet Rig garde les permissions, le nombre de sièges par rôle et les snapshots.',
        /** The person's panel. */
        youText: (machine: string) => `Ce que les équipes te demandent sur ${machine}.`, nothing: 'Rien ne t’attend.', ago: (d: string) => `il y a ${d}`, openMine: 'Ouvrir « À toi »',
        /** What one can do to an agent, said before (`topo-ecrire`, `capture`, `modele`, `neuf`, `arreter`) and after. */
        seat: {
          cancel: 'Annuler', terminal: 'Ouvrir son terminal', restart: 'Redémarrer ce siège',
          running: { write: 'Envoi…', next: 'Enregistrement…', now: 'Relance avec ce modèle…', fresh: 'Relance à neuf en cours…', stop: 'Arrêt en cours…', launch: 'Redémarrage en cours…' } as Record<'write' | 'next' | 'now' | 'fresh' | 'stop' | 'launch', string>,
          write: {
            label: (n: string) => `Message à ${n}`, note: 'Arrive tout de suite dans son terminal. Il travaille peut-être : il le lira à la fin de son étape.', send: 'Envoyer', sent: 'Écrit dans son terminal.',
            /** The third part is a link, kept on one line with its quotes. */ request: ['Pour confier un travail suivi, passe par ', '«\u00a0', 'Nouvelle demande', '\u00a0».'] as readonly [string, string, string, string]
          },
          capture: { title: (n: string) => `Écran de ${n}`, at: (time: string) => `Pris à ${time}.`, again: 'Reprendre une photo', empty: 'Son écran est vide.' },
          model: {
            title: (n: string) => `Changer le modèle de ${n}`, label: 'Modèle', unset: 'modèle non précisé', saved: (m: string) => `Enregistré : ${m}.`, spec: (m: string) => `Sa spec prévoit ${m}.`, unread: 'Ledge n’a pas pu lire les modèles de cette machine.',
            next: 'À sa prochaine reprise', nextNote: 'Rien n’est interrompu.', now: 'Tout de suite',
            nowNote: 'Le siège redémarre et garde sa conversation. Le tour en cours est perdu. Après un /clear, une conversation plus ancienne peut revenir.', go: 'Changer'
          },
          fresh: {
            title: (n: string) => `Relancer ${n} à neuf ?`, lost: 'Perdu :', lostText: 'sa conversation en cours. Son journal reste lisible dans Ledge.',
            kept: 'Gardé :', keptText: (tasks: number) => `son adresse, ses fichiers et ${tasks === 0 ? 'sa place dans l’équipe.' : `${tasks === 1 ? 'sa tâche' : `ses ${tasks} tâches`}, à reprendre. Une tâche commencée revient en attente.`}`,
            recap: 'Lui redonner ses derniers échanges', go: 'Relancer à neuf'
          },
          stop: {
            title: (n: string) => `Arrêter ${n} ?`, closes: 'Son agent se ferme.', holds: 'Il tient :', holdsNone: 'Il ne tient aucune tâche.', reading: 'Lecture de ses tâches…', who: 'Que faire de ses tâches',
            coordinator: 'Les confier au coordinateur', coordinatorNote: 'Ledge les répartit.', noCoordinator: 'Aucun coordinateur ne tourne.',
            other: 'Les confier à un siège précis', pick: 'Siège qui reçoit ses tâches', choose: 'Choisir un siège…', noOther: 'Aucun autre siège ne tourne.',
            leave: 'Les laisser à ce siège', leaveNote: 'Elles attendent qu’il redémarre.', go: 'Arrêter le siège',
            stuck: (title: string, why: string) => `${title} : ne peut pas changer de main${why ? ` (${why})` : ''}`
          },
          /** What came of a gesture. */
          said: {
            adopted: 'OpenRig n’a pas démarré cet agent : il refuse de l’arrêter.',
            busy: 'Une autre action OpenRig est en cours sur cette machine.', busyStill: 'Une autre action OpenRig est en cours sur cette machine : rien n’a bougé.',
            protected: (n: string) => `La protection de saisie de ${n} refuse l’arrêt.`, protectedStill: (n: string) => `La protection de saisie de ${n} refuse l’arrêt : rien n’a bougé.`,
            changedTasks: 'Sa liste de tâches a changé : rien n’a bougé.', listed: 'La voici à jour.', changedSeat: 'Le siège a changé entre-temps.',
            notLive: (n: string) => `${n} ne tourne pas.`, already: (n: string) => `${n} s’était déjà arrêté.`, receiverDown: 'Le siège qui reçoit ses tâches ne tourne pas.', eitherDown: 'Ce siège, ou celui qui reçoit ses tâches, ne tourne pas.',
            tasksStayed: 'Ses tâches sont restées à ce siège.', tasksMaybe: 'Ses tâches ont peut-être changé de main.',
            notMoved: (what: string) => `N’a pas changé de main : ${what}.`,
            moved: (n: number) => plural(n, '1 tâche a changé de main.', `${n} tâches ont changé de main.`), movedYetRuns: (n: number, who: string) => `${plural(n, '1 tâche a changé de main', `${n} tâches ont changé de main`)}, mais ${who} tourne toujours.`,
            late: (n: number, what: string) => `${plural(n, 'Arrivée pendant l’arrêt, restée', 'Arrivées pendant l’arrêt, restées')} à ce siège : ${what}.`,
            reminders: (n: number) => plural(n, '1 rappel posé par un autre outil reste sur ce siège.', `${n} rappels posés par un autre outil restent sur ce siège.`),
            stopped: (n: string) => `${n} est arrêté.`, runs: (n: string) => `${n} tourne.`, stillRuns: (n: string) => `${n} tourne toujours.`, unknown: (n: string) => `OpenRig ne dit pas si ${n} tourne.`,
            attention: (n: string) => `${n} attend quelqu’un dans son terminal.`, promptOpen: 'Son terminal attend une réponse : rien n’a été écrit.',
            writeMaybe: 'Le texte est peut-être arrivé : regarde son terminal avant de l’écrire à nouveau.',
            unconfirmed: 'OpenRig n’a pas confirmé le geste.', lost: 'La réponse s’est perdue : le geste a peut-être été fait.', timeout: (machine: string) => `${machine} n’a pas répondu à temps.`,
            unknownSeat: 'OpenRig ne trouve plus ce siège.', unknownEither: 'OpenRig ne trouve plus l’un de ces deux sièges.', ambiguous: 'Deux rigs portent ce nom : Ledge ne sait pas à quel agent parler.',
            noSnapshot: 'Sans snapshot de son équipe, sa conversation ne pourrait pas revenir.', noSnapshotLeft: 'OpenRig n’a pas de snapshot d’où reprendre sa conversation.',
            noConversation: 'Sa conversation est introuvable.',
            tooOld: 'Cet OpenRig est trop ancien pour ce geste.', failed: 'Le geste n’a pas abouti.', outdated: (machine: string) => `Le Ledge de ${machine} est trop ancien pour ce geste. Mets-le à jour.`,
            modelSaved: 'Le nouveau modèle est enregistré.', modelMaybe: 'Le nouveau modèle est peut-être déjà enregistré.',
            freshDone: (n: string) => `${n} est relancé à neuf.`, newConversation: (n: string) => `${n} est reparti sur une nouvelle conversation.`, conversationUnknown: 'OpenRig ne dit pas sur quelle conversation il est.',
            recapNone: 'OpenRig n’avait pas d’échanges à lui redonner.', recapMaybe: 'OpenRig ne dit pas si ses derniers échanges lui sont parvenus.'
          }
        }
      },
      /** #162: the Missions board (docs/mockups/ledge-openrig-gate-board-flow.html §1-8, ledge-openrig-gate-missions.html §2). */
      missions: {
        search: 'Chercher une mission, une tâche, un siège…',
        gateway: (version: string) => `Passerelle Ledge · relay (pull) · OpenRig ${version}`,
        live: (ago: string) => `en direct · dernier événement il y a ${ago}`, liveNow: 'en direct', offline: 'hors ligne', partial: 'lecture partielle',
        defaultPerson: 'ledge · personne par défaut',
        coordinator: 'coordinateur', handling: (n: number) => `répartit ${n} ${n > 1 ? 'demandes' : 'demande'}`, coordinatorName: 'Ledge',
        write: 'Écrire à Ledge', hideDelivered: 'Masquer les livrées', newRequest: '+ Nouvelle demande',
        /** #196: the « Autorisation » Ledge raises when Claude Code's auto mode refused a seat's action (docs/mockups/ledge-openrig-auto-denied.md,
         *  board-auto-denied/words.ts). « Le mode auto a refusé » and « Raison : » are the session thread's `autoDenied`. */
        denied: {
          mark: 'mode auto',
          markTitle: 'Levée par Ledge : le mode auto de Claude Code a refusé une action, et le siège attend.',
          refused: 'Le mode auto a refusé',
          reason: (r: string) => `Raison : ${r}`,
          noAsk: (who: string) => `${who} ne t’a rien demandé : son tour s’est arrêté sur ce refus, et sa tâche n’a pas avancé depuis.`,
          open: (who: string) => `Ouvrir la session de ${who}`,
          openNote: 'Son terminal : tu y accordes l’action, ou tu lui dis de faire autrement.',
          noSession: (who: string, sayNow: string) => `Ledge ne voit pas la session de ${who} sur cette machine. Écris-lui ci-dessous : « ${sayNow} » tape ton message dans son terminal.`,
          more: (n: number) => `+${n} ${n > 1 ? 'autres refus' : 'autre refus'} avant`,
          less: 'Masquer les refus d’avant'
        },
        /** The archive of delivered tasks (docs/mockups/ledge-openrig-board-archive.md, « Textes »). */
        archive: {
          button: 'Archives', back: '← Tableau', title: 'Archives',
          sub: (n: number) => `${n} ${plural(n, 'tâche sortie', 'tâches sorties')} de Livré`,
          /** The daemon read only part of the ended rows: the total is a minimum. */
          subPartial: (n: number) => `au moins ${n} ${plural(n, 'tâche sortie', 'tâches sorties')} de Livré`,
          notSaved: 'Délai non enregistré.',
          after: 'Archiver après',
          delays: { '12h': '12 heures', '1d': '1 jour', '3d': '3 jours', '7d': '1 semaine' } as Record<'12h' | '1d' | '3d' | '7d', string>,
          afterHint: 'Une tâche livrée quitte la colonne Livré après ce délai. Rien n’est effacé dans OpenRig.',
          today: 'Aujourd’hui', yesterday: 'Hier', older: 'Plus anciennes',
          empty: 'Rien aux archives pour l’instant.', noMatch: 'Aucune tâche archivée ne correspond.', listLabel: 'Tâches archivées'
        },
        columns: { mine: 'À toi', waiting: 'En attente', running: 'En cours', delivered: 'Livré' } as Record<'mine' | 'waiting' | 'running' | 'delivered', string>,
        lane: 'Coordinateur',
        kinds: {
          question: 'Question', permission: 'Autorisation', team_choice: 'Choix d’équipe', blocked: 'Bloquée', held: 'Attente prévue', stalled: 'Sans activité',
          unclaimed: 'À prendre', working: 'En cours', delivered: 'Livré', denied: 'Refusée', canceled: 'Annulée'
        } as Record<'question' | 'permission' | 'team_choice' | 'blocked' | 'held' | 'stalled' | 'unclaimed' | 'working' | 'delivered' | 'denied' | 'canceled', string>,
        /** What the person last sent, in place of the kind until the agent resumes (#217; docs/mockups/ledge-missions-answer.html). */
        sentLabels: { answered: 'Réponse envoyée', allowed: 'Autorisé une fois', refused: 'Refusé', woken: 'Réveil envoyé', lifted: 'Attente levée' } as Record<'answered' | 'allowed' | 'refused' | 'woken' | 'lifted', string>,
        resuming: (who: string) => `En attente de la reprise ${deName(who)}.`, silentLine: (who: string) => `${who} ne donne plus signe d’activité.`, notStarted: (who: string) => `${who} n’a pas encore commencé.`,
        openCard: (title: string) => `Détails : ${title}`, openSession: (who: string) => `Ouvrir la session ${deName(who)}`,
        attach: {
          badge: 'Sans mission', tip: 'Rattacher à une mission', mission: 'Mission', choose: 'Choisir une mission…', fresh: 'Nouvelle mission',
          forGood: 'Définitif : OpenRig ne permet pas de le retirer.', submit: 'Rattacher', cancel: 'Annuler',
          already: 'Cette tâche a déjà une mission.', invalid: 'identifiant de mission invalide',
          attached: (mission: string) => `Tâche rattachée à « ${mission} ».`, created: (mission: string) => `Mission « ${mission} » créée.`
        },
        nobody: 'personne n’y travaille', waitsRow: 'Attend', wakeAt: (time: string) => `réveil à ${time}`,
        acts: { waits: 't’attend', works: 'travaille', prompt: 'à l’invite', waiting: 'en attente', silent: 'sans activité', ended: 'terminé' },
        details: 'Détails ›', updates: (n: number) => `${n} ${n > 1 ? 'nouveautés' : 'nouveauté'}`,
        mockups: (n: number) => `${n} ${n > 1 ? 'maquettes' : 'maquette'}`, mockupsTitle: 'Maquettes',
        drawer: (title: string) => `Carte : ${title}`, close: 'Fermer',
        tabs: { activity: 'Activité', deliverables: 'Livrables', request: 'Demande' }, tabsLabel: 'Détails',
        lead: (who: string) => `Responsable · ${who}`, looseBy: (who: string) => `Sans mission · créée par ${who}`,
        loading: 'Chargement…', you: 'toi',
        now: 'En ce moment', history: 'Historique', noHistory: 'Rien dans l’historique pour l’instant.',
        /** One line of « Historique » each. */
        events: {
          gave: (who: string, title: string, to: string) => `${who} confie « ${title} » à ${to}.`, youGave: (title: string, to: string) => `Tu confies « ${title} » à ${to}.`,
          handedOn: (who: string, title: string) => `${who} confie « ${title} ».`, youHandedOn: (title: string) => `Tu confies « ${title} ».`,
          made: (who: string, to: string) => `${who} crée la tâche pour ${to}.`, youMade: (to: string) => `Tu crées la tâche pour ${to}.`,
          created: (who: string, title: string) => `${who} crée la tâche « ${title} ».`,
          moved: (title: string | undefined, from: string, to: string, reason?: string) => `${title === undefined ? 'La tâche' : `« ${title} »`} passe de ${from} à ${to}.${reason ? ` Raison : ${reason}` : ''}`,
          asks: (who: string, question: string) => `${who} te demande : « ${question} »`, answered: (text: string) => `Tu réponds : « ${text} ».`,
          allowed: 'Tu autorises cette commande une fois.', refused: 'Tu refuses la commande.',
          attached: (title: string) => `Tu rattaches « ${title} » à cette mission.`, attachedNew: 'Tu crées une mission à partir de cette tâche.',
          said: (who: string, text: string) => `${who} : ${text}`
        },
        allTasks: (n: number) => `Voir toutes les tâches (${n})`, hideTasks: 'Masquer les tâches',
        taskGroups: { mine: 'À toi', running: 'En cours', waiting: 'En attente', done: 'Terminées', canceled: 'Annulées' } as Record<'mine' | 'running' | 'waiting' | 'done' | 'canceled', string>,
        outs: { pr: 'Pull request', checks: 'Vérifications', branch: 'Branche', evidence: 'Preuve' } as Record<'pr' | 'checks' | 'branch' | 'evidence', string>, noOuts: 'Aucun livrable pour l’instant.',
        reportCut: 'La fin du compte rendu n’est pas affichée ici.',
        /** Suivi des demandes (docs/mockups/ledge-suivi-demandes.html, cartes 2, 4 et 6 ; validé 1A 4A le 23/12) : les nouvelles en tête
         *  d'« Activité », le résultat d'une demande livrée, une demande « À prendre » depuis plus de 5 min. */
        follow: {
          news: 'Nouvelles', newsSince: 'depuis ta dernière visite', result: 'Résultat',
          late: (who: string, age: string) => `${who} n’a pas pris ta demande depuis ${age}.`,
          lateHead: (who: string, age: string) => `${who} n’a pas pris ta demande depuis ${age}`,
          usually: 'Il la prend d’habitude en moins d’une minute.', colon: ' : ',
          seen: (n: number) => `Tu as vu ${n} ${n > 1 ? 'nouvelles' : 'nouvelle'}.`
        },
        proofStates: { open: 'Ouverte, pas encore fusionnée', merged: 'Fusionnée', closed: 'Fermée sans fusion', passed: 'Passée', failed: 'Échouée', unverified: 'non vérifié' } as Record<'open' | 'merged' | 'closed' | 'passed' | 'failed' | 'unverified', string>,
        pr: (label: string) => `PR ${label}`, checks: { ci: 'CI', review: 'Revue' } as Record<'ci' | 'review', string>,
        checkStates: { ci: { passed: 'CI verte', failed: 'CI rouge' }, review: { passed: 'Revue approuvée', failed: 'Revue non approuvée' } } as Record<'ci' | 'review', Record<'passed' | 'failed', string>>,
        firstRequest: 'Demande initiale', followups: 'Compléments', yourAnswer: (at: string) => `Ta réponse · ${at}`,
        noRequest: 'Aucune demande liée.', noRequestLoose: 'Aucune demande liée : cette tâche n’a pas de mission.',
        /** What the mission needs from the person, on top of its panel. */
        permissionNeeded: 'Autorisation requise', allowOnce: 'Autoriser une fois', refuse: 'Refuser',
        unknownCommand: 'La commande exacte n’est pas connue ici. Ouvre la session pour la lire et répondre.',
        /** docs/mockups/ledge-openrig-board-asks.md: a permission its agent wrote itself, several asks on one mission, an ask's number, when the board was read, an ask that may be settled. */
        written: (who: string) => `${who} décrit l’action en ses propres mots : il n’y a pas de commande exacte. Lis le détail avant de répondre.`,
        many: {
          count: (i: number, n: number) => `${i} sur ${n}`,
          countTitle: (n: number) => `${n} demandes t’attendent sur cette mission. La carte et le panneau montrent la même.`,
          nav: (i: number, n: number) => `Demande ${i} sur ${n}`, oldest: 'la plus ancienne', prev: 'Demande précédente', next: 'Demande suivante',
          afterSent: (who: string) => `Réponse envoyée à ${who}. Voici la suivante.`
        },
        refs: { number: 'Numéro de la demande', cites: 'Elle cite', copy: 'Copier', copied: 'Copié' },
        read: {
          at: (t: string) => `en direct · lu à ${t}`, partial: (t: string) => `lecture partielle · dernière lecture complète à ${t}`, offline: (t: string) => `hors ligne · dernière lecture à ${t}`,
          partialNone: 'lecture partielle · pas encore de lecture complète',
          title: 'Ledge relit le tableau toutes les 15 secondes et à chaque changement dans OpenRig.',
          partialTitle: 'OpenRig répond lentement : les dernières lectures n’ont pas tout rapporté. Ce qui n’a pas été relu reste affiché.'
        },
        maybe: {
          label: 'peut-être réglée', title: (t: string) => `Pas revue depuis ${t} : elle a peut-être été réglée ou close entre-temps.`,
          note: (t: string) => `Peut-être déjà réglée : OpenRig n’a pas pu tout relire depuis ${t}. Tu peux répondre ; si elle l’était, Ledge te le dira.`,
          count: (k: number) => `dont ${k} peut-être ${k > 1 ? 'réglées' : 'réglée'}`
        },
        runnerCommand: 'L’agent ne donne pas la commande exacte. Tu peux refuser ici, ou répondre dans OpenRig.', runnerOnly: 'L’agent ne donne pas la commande exacte. Réponds dans OpenRig.',
        /** Said to a screen reader when a decision that took the place of another can be answered. */ active: 'Les boutons sont actifs.',
        maskedCommand: 'Une partie est masquée par OpenRig : elle ressemble à un secret.',
        promptChanged: 'La demande a changé : relis-la avant de répondre.',
        maybeSent: 'Envoi incertain : la réponse est peut-être partie.',
        yourWords: 'Ta réponse', answerTo: (who: string) => `Ta réponse à ${who}…`,
        silentSince: (age: string) => `Sans activité depuis ${age}`, wake: (who: string) => `Réveiller ${who}`,
        notResumed: 'La reprise n’est pas encore confirmée.',
        /** The gestures on one task. */
        taskActions: 'Actions sur la tâche', newAgent: 'Nouvel agent', reason: 'Ta raison (facultatif)', reasonLabel: 'Ta raison',
        taskActs: { resume: 'Lever l’attente…', reassign: 'Réassigner…', cancel: 'Annuler la tâche…' } as Record<'resume' | 'reassign' | 'cancel', string>,
        doActs: { resume: 'Lever l’attente', reassign: 'Réassigner', cancel: 'Annuler la tâche' } as Record<'resume' | 'reassign' | 'cancel', string>,
        /** The write bar. */
        recipient: 'Destinataire', writeTo: 'Écrire à l’agent', writeToPlaceholder: 'Écrire à l’agent…', toldTo: (who: string) => `Envoyé à ${who}.`,
        send: 'Envoyer', sent: 'Envoyé.', failed: (why: string) => `Pas envoyé : ${why}`,
        relaunch: 'Relancer', relaunchPlaceholder: 'Une nouvelle demande liée à celle-ci…', relaunchFoot: 'nouvelle ligne liée à celle-ci',
        errors: {
          offline: 'cette machine est hors ligne', outdated: 'le Ledge de cette machine est trop ancien', uncertain: 'peut-être parti, sans confirmation : regarde la carte avant de renvoyer',
          openrig_stopped: 'OpenRig est arrêté', unreachable: 'OpenRig ne répond pas', not_found: 'ligne introuvable', refused: 'OpenRig a refusé',
          to_required: 'choisis un siège', invalid: 'adresse de siège invalide (nom@rig)', seat_stopped: 'ce siège n’existe pas ou est arrêté',
          no_coordinator: 'aucun coordinateur pour recevoir la demande', no_lead: 'cette mission n’a pas de tête d’équipe'
        } as Record<string, string>,
        dialog: {
          title: 'Nouvelle demande', want: 'Demande', wantPlaceholder: 'Décris ce que tu veux et cite le projet concerné.',
          doneWhen: 'Résultat attendu', optional: 'facultatif', doneWhenPlaceholder: 'Ex. : l’export s’ouvre dans Excel et les tests passent',
          mission: 'Mission', missionAuto: 'Ledge choisit : une mission existante ou une nouvelle',
          missionHint: 'Une mission regroupe les tâches d’un même objectif. C’est une carte du tableau.',
          target: 'Confier à', coordinator: 'Ledge', coordinatorHint: 'Il choisit l’équipe et lui transmet la demande.',
          team: 'L’équipe de la mission', teamHint: (mission: string) => `Le responsable de « ${mission} » la reçoit directement.`, teamFirst: 'Choisis d’abord une mission existante.',
          seat: 'Un agent précis', seatHint: 'Il reçoit la demande directement, sans passer par Ledge.', seatLabel: 'Agent', noSeat: 'Aucun agent démarré',
          urgency: 'Urgence', routine: 'Normale', urgent: 'Urgente', askBeforeTeam: 'Me demander avant de lancer une équipe',
          sentTo: 'Envoyée à', sentToLead: (mission: string) => `Envoyée au responsable de « ${mission} »`,
          cancel: 'Annuler', send: 'Envoyer', sending: 'Envoi…'
        },
        gate: {
          title: 'Ledge comme passerelle',
          state: { not_set_up: 'non branchée', needs_restart: 'à redémarrer', openrig_too_old: 'OpenRig trop ancien', unreachable: 'injoignable' } as Record<'not_set_up' | 'needs_restart' | 'openrig_too_old' | 'unreachable', string>,
          intro: 'Aujourd’hui, ce qu’OpenRig te demande attend dans son Feed. Une fois Ledge branché, tout arrive ici, avec un accusé de réception pour chaque envoi.',
          inbound: 'OpenRig → Ledge', inboundWhat: 'questions, décisions, escalades, points d’étape et résumés (relay, mode pull)',
          outbound: 'Ledge → OpenRig', outboundWhat: 'tes réponses et tes commentaires (app « ledge », attribuée à ledge@external)',
          person: 'Personne', personValue: 'ledge · ledge@external', becomesDefault: 'devient la personne par défaut', isDefault: 'par défaut',
          connectNote: 'Connecter Ledge fait de ledge la personne par défaut d’OpenRig : ses questions arrivent ici.',
          restartNote: 'Le daemon OpenRig doit redémarrer pour prendre le lien. Les sièges de ses rigs continuent dans tmux. Les messages envoyés pendant la minute du redémarrage arrivent ensuite.',
          connect: 'Connecter Ledge à OpenRig', restart: 'Redémarrer OpenRig', working: 'En cours…',
          tooOld: 'La passerelle demande OpenRig 0.8.1 ou plus récent.', unreachableNote: 'OpenRig ne répond pas sur cette machine.',
          failed: (step: string, why: string) => `Échec (${step}) : ${why}`,
          steps: { env: 'fichier du lien', binding: 'lien de la personne', default: 'personne par défaut', credential: 'jeton d’app', restart: 'redémarrage' } as Record<'env' | 'binding' | 'default' | 'credential' | 'restart', string>
        }
      }
    },
    /** The « Lancer un rig » modal (IDE lot 7d, mockup rigLaunchModal()). */
    launchRig: {
      title: 'Lancer un rig', sub: (machine: string) => `Sur ${machine}. Ctrl+Entrée lance, Échap ferme.`,
      from: 'Partir de', running: 'Déjà en marche · gère-le dans sa vue Rig',
      savedSpec: (n: number, source?: 'builtin' | 'user') => `Spec enregistrée · ${n} ${n > 1 ? 'sièges' : 'siège'}${source === 'builtin' ? ' · intégrée' : source === 'user' ? ' · à moi' : ''}`,
      stoppedRig: (n: number) => `Spec enregistrée · ${n} ${n > 1 ? 'sièges' : 'siège'} · arrêté`,
      empty: 'Rig vide', emptySub: 'Un lead, un siège d’implémentation, à compléter', noFactory: 'La spec factory manque sur cette machine',
      operator: 'Composer avec l’operator', operatorSub: 'Décris le besoin, il propose l’équipe', kernelOff: 'Le kernel doit tourner',
      name: 'Nom', machine: 'Machine', folder: 'Dossier', seats: 'Sièges', toFill: 'à compléter', permissions: 'Permissions', mixed: 'Mixte : les sièges n’ont pas tous le même niveau.',
      resume: 'Reprise', resumeLast: (date: string) => `Reprendre le dernier snapshot (${date})`, noSnapshot: 'Aucun snapshot',
      noFresh: 'Le Ledge de cette machine est trop ancien pour relancer les sièges à neuf.', gone: 'Ce choix n’est plus proposé : choisis une carte.',
      command: 'Commande', go: 'Lancer', keys: 'Ctrl Entrée', cancel: 'Annuler', opensTab: (name: string) => `Ouvre la vue Rig de ${name}.`, more: 'Plus d’options',
      want: 'Ce que tu veux', wantPlaceholder: 'Ex. : une équipe pour relire la MR !412 de synapse, un lead et deux relecteurs.',
      wantHint: 'L’operator du kernel propose une équipe dans son fil. Rien ne démarre avant que tu valides.',
      ask: 'Demander à l’operator', asking: 'Envoi…', composing: 'L’operator compose une équipe dans son fil.',
      daemonStopped: (machine: string) => `Le daemon OpenRig est arrêté sur ${machine}.`,
      problems: {
        exists: (machine: string) => `Un rig de ce nom existe déjà sur ${machine}.`, name: 'Un nom de rig : lettres, chiffres, point, - et _, sans espace.',
        cwd: 'Choisis le dossier de travail.', noSeat: 'Il faut au moins un siège.'
      },
      goalErrors: {
        no_operator: 'Le kernel n’a pas d’operator pour recevoir la demande.', openrig_stopped: 'OpenRig est arrêté sur cette machine.',
        unreachable: 'L’operator ne répond pas.', uncertain: 'La demande est peut-être partie, sans confirmation : regarde le fil de l’operator avant de la renvoyer.',
        refused: 'L’operator a refusé la demande.', offline: 'Cette machine est hors ligne.', outdated: 'Le Ledge de cette machine est trop ancien pour écrire à l’operator.'
      } as Record<string, string>
    },
    /** The « Rig · name » tab (IDE lot 7c). */
    rigTab: {
      title: (rig: string, machine?: string) => (machine ? `Rig · ${rig} · ${machine}` : `Rig · ${rig}`),
      topology: 'Topologie', topologyRunning: 'clic sur un siège : son fil', topologyStopped: 'les sièges démarrent avec le rig', loading: 'Lecture…',
      legend: 'Liens', delegates_to: 'delegates_to', escalates_to: 'escalates_to', collaborates_with: 'collaborates_with',
      running: 'en marche', stopped: 'arrêté', seatsAt: (n: number, machine: string) => `${n} ${n > 1 ? 'sièges' : 'siège'} · ${machine}`,
      start: 'Démarrer', restart: 'Redémarrer', stop: 'Arrêter',
      settings: 'Réglages', specUnknown: 'Spec inconnue : rig lancé hors de Ledge',
      permissions: 'Permissions', permissionsLabel: 'Niveau de permissions',
      level: { spec: 'Spec', auto: 'Auto', standard: 'Standard', open: 'Ouvert', yolo: 'YOLO', locked: 'Verrouillé' } as Record<string, string>,
      specPolicy: (p: string) => `Spec : ${p}`, noSeats: 'Aucun siège connu : rien à régler pour l’instant.', specNoPolicy: 'La spec de ce rig ne donne aucune politique connue.',
      nextLaunch: 'Un changement vaut au prochain lancement du rig.', mixed: 'Mixte', mixedSeat: (name: string, summary: string) => `${name} : ${summary}`,
      errors: { daemon_stopped: 'Le daemon OpenRig est arrêté.', unknown_rig: 'Ce rig n’existe plus sur cette machine.', openrig_too_old: 'Le remplacement demande OpenRig 0.8.1 ou plus récent.', queue_unreadable: 'La file d’OpenRig ne se lit pas : les lignes de Max ne peuvent pas être listées.', install_failed: 'La spec du coordinateur n’a pas pu être installée.', bad_model: 'Ce nom de modèle n’est pas accepté.', round_trip: 'Le coordinateur n’a pas pris la ligne d’essai à temps.', bad_row_id: 'Une ligne de Max a un identifiant refusé.' } as Record<string, string>,
      policyErrors: {
        spec_unknown: 'Ledge ne retrouve pas la spec de ce rig : « Spec » n’est pas possible.',
        spec_no_policy: 'La spec de ce rig ne donne aucune politique de permissions : « Spec » n’est pas possible.',
        spec_policy_unsupported: 'La politique de cette spec n’est pas l’une des cinq que Ledge sait appliquer.'
      } as Record<string, string>,
      seatsByRole: 'Sièges par rôle', seatsLocked: '· modifiables quand le rig tourne', apply: 'Appliquer', applying: 'En cours…', revert: 'Annuler',
      planAdd: (ids: readonly string[]) => `Ajoute ${ids.join(', ')}`, planRemove: (ids: readonly string[]) => `Retire ${ids.join(', ')}`,
      lastSnapshot: 'Dernier snapshot', noSnapshot: 'Aucun snapshot', snapshotNow: 'Snapshot maintenant',
      queue: 'File OpenRig', queueTruncated: 'Les plus anciennes ne sont pas montrées', needsInput: 'Cette ligne attend votre réponse',
      state: { pending: 'en attente', 'in-progress': 'en cours', blocked: 'bloquée' } as Record<string, string>,
      age: (a: 'now' | { n: number; unit: 'min' | 'h' | 'd' }) => (a === 'now' ? '< 1 min' : `${a.n} ${a.unit === 'd' ? 'j' : a.unit}`),
      role: 'Rôle', roleBody: ['Le rig d’OpenRig lui-même. L’', 'operator', ' t’aide à composer et lancer une équipe ; l’', 'advisor', ' relit les plans ; le ', 'queue worker', ' route les lignes de queue entre les sièges.'] as readonly string[],
      coordRoleBody: ['Le coordinateur : un seul agent, ', 'Ledge', ', qui répartit le travail entre tes équipes et reçoit ce que recevait le kernel.'] as readonly string[],
      talkToOperator: 'Parler à l’operator', rigAbsent: (rig: string) => `Le rig « ${rig} » n’existe plus sur cette machine.`, badRef: 'Cet onglet ne désigne aucun rig.'
    },
    brand: 'Ledge', searchPlaceholder: 'Session, commande, tâche, rig…', searchKey: 'Ctrl K',
    /** The bottom panel's « + ▾ » menu (IDE lot 5). */
    panel: {
      shells: { title: 'Nouveau terminal', local: 'Locaux', ledge: 'Ledge', machines: 'Machines', wsl: 'WSL', powershell: 'PowerShell', cmd: 'Invite de commandes', gitBash: 'Git Bash', ledgeHint: 'ledge, rig', ssh: 'SSH', isDefault: 'par défaut' },
      newTerminal: 'Nouveau terminal', newTerminalTip: 'Nouveau terminal : choisir le shell',
      /** A tile's tab: « , ou hors de la fenêtre » comes with the windows (lot 9). */ drag: 'Glisser vers un groupe', close: 'Fermer',
      // #299 (docs/mockups/ledge-shell-marks.html): a free shell's command marks.
      marks: { exitCode: (n: number, d?: string) => (d ? `Code de sortie ${n} · ${d}` : `Code de sortie ${n}`), running: (d?: string) => (d ? `En cours · ${d}` : 'En cours'), copyCommand: 'Copier la commande', copyOutput: 'Copier la sortie', runAgain: 'Relancer' },
      shellKind: 'shell', shellTitle: (title: string) => `>_ ${title}`, noTerms: 'Aucun terminal. « + » en ouvre un.',
      lastClosed: 'Dernier terminal fermé : le panneau du bas se masque. Ctrl+J le rouvre avec un shell.',
      /** A dock tab dropped on the panel: a terminal comes back; anything else stays. */
      broughtBack: 'Terminal ramené dans le panneau du bas.', onlyTerms: 'Seuls les terminaux se rangent dans le panneau du bas.'
    },
    sideToggle: 'Barre latérale (Ctrl+B)', bottomToggle: 'Panneau du bas (Ctrl+J)',
    activityLabel: 'Barre d’activité', projects: 'Projets', rigs: 'Rigs OpenRig',
    atelierTab: 'Atelier (onglet)', settingsTab: 'Réglages (onglet)',
    resizeEdge: 'Glisser pour redimensionner · double-clic : largeur par défaut', resizeBottom: 'Glisser pour redimensionner · double-clic : hauteur par défaut',
    waiting: (n: number) => (n === 1 ? '1 demande' : `${n} demandes`),
    tabTerminalView: 'Vue terminal', tagLine: (label: string, value: string) => `${label} : ${value}`, toTerminal: 'Basculer sur le terminal', toThread: 'Revenir au fil', viewKey: (key: string) => `Ctrl ${key}`, relievedByEntry: (name: string) => `Relevée par ${name}`, relievesEntry: (name: string) => `Relève de ${name}`,
    closeThisTab: 'Fermer l’onglet', closeOthers: 'Fermer les autres', tabMenu: 'Onglet', changesTitle: (name: string) => `Modifications · ${name}`,
    openrigTitle: (machine: string) => `OpenRig · ${machine}`, closeTab: (name: string) => `Fermer ${name}`, editorLabel: 'Zone d’édition',
    bottomLabel: 'Panneau du bas', terminals: 'Terminaux', output: 'Sortie', outputEmpty: 'Aucune commande rig lancée depuis l’ouverture de Ledge.', outputTip: 'Sortie : les commandes rig lancées par Ledge et leur résultat', hidePanel: 'Masquer le panneau',
    changeModel: 'Changer de modèle', context: (used: string, window: string) => `Contexte : ${used} / ${window}`, branch: (b: string) => `Branche ${b}`,
    interrupt: 'Interrompre', interruptRefused: (name: string, why: string) => `Interruption de ${name} refusée : ${why}`,
    changesChip: (n: number) => `Modifications : ${n} fichier${n > 1 ? 's' : ''} · à côté, dans un groupe lié`,
    replyPlaceholder: (name: string) => `Répondre à ${name}…  Entrée envoie, Maj+Entrée passe à la ligne`,
    replyPlaceholderSeat: (name: string) => `Répondre à ${name} (rig send)…  Entrée envoie, Maj+Entrée passe à la ligne`,
    newSession: 'Nouvelle session (N)',
    // Lot 3: split (Ctrl+\), the empty group (mockup emptyGroup()), the link square (mockup .lkbtn).
    split: 'Diviser à droite', splitTip: 'Diviser à droite (Ctrl+\\)', splitKey: 'Ctrl \\', splitDown: 'Diviser en bas', linkTip: 'Lier ce groupe : choisir une couleur', linkMenu: 'Lier ce groupe', linkNone: 'Aucune liaison', linkCurrent: 'actuelle', linkGroups: (n: number) => (n > 1 ? `${n} groupes` : '1 groupe'),
    links: { violet: 'Violet', teal: 'Vert d’eau', rose: 'Rose', lime: 'Citron vert', fuchsia: 'Fuchsia', sand: 'Sable' } as Record<'violet' | 'teal' | 'rose' | 'lime' | 'fuchsia' | 'sand', string>,
    operations: 'Opérations', usageOnce: (harness: string, window: string, line: string) => `${harness} · ${window} : ${line}`,
    closeGroupTip: 'Fermer le groupe (Ctrl+W)',
    /** The zone at the right end of the editing area while a tab is dragged (mockup `.dropnew`), on two lines. */
    dropNew: ['Déposer ici :', 'nouveau groupe'],
    // Lot 9, v27 (docs/ide-workspace/ide-workspace.md, « Fenêtres détachées »).
    windows: {
      taskbar: (tab: string) => `${tab} — Ledge`,
      closeTip: 'Fermer : les onglets reviennent dans la fenêtre principale',
      closed: (n: number) => (n > 1 ? `Fenêtre fermée : ses ${n} onglets reviennent dans la fenêtre principale.` : 'Fenêtre fermée : son onglet revient dans la fenêtre principale.'),
      tearTab: "Lâchez l'onglet hors de la fenêtre pour l'ouvrir dans une nouvelle fenêtre",
      tearTerm: "Lâchez le terminal hors de la fenêtre pour l'ouvrir dans une nouvelle fenêtre",
      tearOut: 'Lâchez : nouvelle fenêtre',
      /** #128 « Pages »: a tab's menu and the palette send tabs to a detached window. */
      newWindow: 'Ouvrir dans une nouvelle fenêtre', moveTo: (name: string) => `Déplacer vers « ${name} »`, toMain: 'Ramener dans la fenêtre principale',
      detachGroup: 'Tout le groupe dans une nouvelle fenêtre',
      paletteNewWindow: 'Onglet actif : ouvrir dans une nouvelle fenêtre', paletteMoveTo: (name: string) => `Onglet actif : déplacer vers « ${name} »`,
      paletteToMain: 'Onglet actif : ramener dans la fenêtre principale', paletteDetachGroup: 'Regrouper les onglets du groupe dans une nouvelle fenêtre'
    },
    /** « Dispositions » (mockup menuHtml() `layout`): the status bar's menu, the palette's commands, Settings › Workspace. */
    dispositions: {
      title: 'Dispositions', tip: 'Dispositions : appliquer, enregistrer',
      none: 'Disposition', noneTip: 'Aucune disposition enregistrée', empty: 'Aucune disposition enregistrée.',
      current: 'actuelle', modified: 'modifiée', modTip: 'Modifiée depuis qu’elle a été appliquée',
      shape: (g: number, w: number): string => `${g} groupe${g > 1 ? 's' : ''}${w ? ` · ${w} fenêtre${w > 1 ? 's' : ''}` : ''}`,
      saveCurrent: 'Enregistrer la disposition actuelle…', saveInto: (name: string) => `Enregistrer dans « ${name} »`, saveAs: 'Enregistrer sous un nouveau nom…',
      namePlaceholder: 'Nom, puis Entrée', nameLabel: 'Nom de la disposition', taken: (name: string) => `« ${name} » existe déjà : Entrée pour la remplacer.`,
      manage: 'Gérer les dispositions', manageHint: 'Réglages',
      applied: (name: string) => `Disposition « ${name} »`, saved: (name: string) => `Disposition « ${name} » enregistrée`, replaced: (name: string) => `Disposition « ${name} » remplacée`,
      gone: (name: string, n: number): string => (n > 1 ? `« ${name} » : ${n} onglets ne sont pas rouverts, leur session ou leur rig n’existe plus.` : `« ${name} » : 1 onglet n’est pas rouvert, sa session ou son rig n’existe plus.`)
    },
    /** The IDE palette (Ctrl+K; mockup `palItems`): `@` the sessions and seats, `>` the commands. */
    palette: {
      label: 'Palette', placeholder: 'Session (@), commande (>), ou un mot…', results: 'Résultats', empty: 'Rien ne correspond.',
      browse: '↑↓ choisir', open: 'Entrée ouvrir', close: 'Échap fermer', archived: (project: string) => `${project} · archivée`,
      current: 'actuelle', stopped: 'arrêté',
      commands: {
        newSession: 'Nouvelle session', atelier: 'Ouvrir l’atelier', settings: 'Ouvrir les réglages', prs: 'MR et PR',
        terminal: 'Nouveau terminal', split: 'Diviser le groupe à droite', splitDown: 'Diviser le groupe en bas', bottom: 'Afficher ou masquer le panneau du bas',
        launchRig: 'Lancer un rig…', rigView: (rig: string) => `Vue Rig : ${rig}`, orSection: (section: string) => `OpenRig : ${section}`, showMachine: (machine: string) => `Afficher la machine : ${machine}`,
        saveDisposition: 'Enregistrer la disposition…', disposition: (name: string) => `Disposition : ${name}`,
        routines: 'Routines : afficher', newRoutine: 'Routines : nouvelle routine'
      }
    },
    /** The explorer's session menu, IDE only (mockup menuHtml() `ctx`): where to open, and the agent's terminal tab. */
    menu: {
      open: 'Ouvrir', openKey: 'Entrée', openRight: 'Ouvrir à droite', openRightKey: 'Ctrl clic',
      terminal: 'Son terminal', capture: 'Capture dans un terminal', message: 'Envoyer un message…'
    },
    /** « Ouvrir dans… » (lot 11, docs/mockups/ledge-ide-open-in.html): the entry, and the toasts when the editor does not open. */
    openIn: {
      menu: (editor: string) => `Ouvrir dans ${editor}`,
      missing: (editor: string) => `${editor} n’est pas installé sur ce PC : choisissez un autre éditeur.`,
      zedWsl: 'Zed n’ouvre pas les dossiers WSL : choisissez Cursor ou VS Code.',
      settings: 'Réglages',
      failed: (editor: string, reason: string) => `${editor} n’a pas pu s’ouvrir : ${reason}`,
      reason: { exe: 'le programme ne démarre pas.', distro: 'la distribution WSL ne répond pas.', path: 'WSL ne peut pas recevoir ce chemin.', machine: 'la machine de cette session ne fait plus partie de vos machines.' }
    },
    /** A group without tabs (mockup docs/mockups/accueil-vide): the welcome, in the window's only group as in a split. */
    welcome: {
      brand: 'Ledge', start: 'Démarrer', recent: 'Récentes', terminal: (name: string) => `Terminal · ${name}`,
      /** A seat's: its terminal is a read-only capture (R3). */ capture: (name: string) => `Capture · ${name}`,
      newSession: 'Nouvelle session', search: 'Aller à une session', nextAsk: 'Prochaine demande',
      openrig: 'OpenRig', atelier: 'Atelier', shell: 'Terminal', settings: 'Réglages', allSessions: 'Toutes les sessions…',
      tip: 'Astuce : lie ce groupe (carré à gauche des onglets) avec celui de la session : il suivra la session choisie.',
      reopenTip: 'Glisse une session de l’explorateur ici, ou rouvre le dernier onglet fermé :'
    },
    /** Settings › General: the sessions whose tab was open, ended by the stop, resumed at start. */
    resumeSetting: 'Au démarrage, reprendre les sessions ouvertes',
    resumeHint: 'Les sessions qui avaient un onglet ouvert à la fermeture de Ledge reprennent dans leur onglet. Une session que tu as terminée ne repart pas.',
    resumeOff: 'Reprise des sessions au démarrage désactivée',
    resumed: (n: number) => plural(n, `${n} session reprise`, `${n} sessions reprises`)
  },
  // MR et PR (lot 8b, docs/mockups/ledge-ide-interactive.html : explorer `prs`, prPage, pipeGraph, statusbar).
  forge: {
    view: 'MR et PR', hosts: 'GitHub · GitLab',
    foot: 'Les MR et PR que vous avez créées, qui vous sont assignées ou que vous devez relire, sur chaque forge connectée (gh, glab). Clic : la MR ou PR dans un onglet.',
    search: 'Chercher : réf, titre, dépôt', rolesLabel: 'Rôle',
    roles: { all: 'Toutes', author: 'Créées', assignee: 'Assignées', reviewer: 'À relire' } as Record<'all' | 'author' | 'assignee' | 'reviewer', string>,
    pill: { author: 'créée', assignee: 'assignée', reviewer: 'à relire', tracked: 'branche suivie' } as Record<'author' | 'assignee' | 'reviewer' | 'tracked', string>,
    closedFor: (n: number, days: number) => `Fusionnées et fermées · ${n} · ${days} derniers jours`,
    none: 'Aucune MR ou PR ne correspond.', clear: 'Effacer le filtre',
    rowTip: 'Clic : ouvrir · Ctrl+clic : à droite',
    host: { github: 'GitHub', gitlab: 'GitLab' } as Record<'github' | 'gitlab', string>,
    kind: { github: 'GitHub · PR', gitlab: 'GitLab · MR' } as Record<'github' | 'gitlab', string>,
    state: { draft: 'brouillon', open: 'ouverte', review: 'en revue', merged: 'fusionnée', closed: 'fermée' } as Record<'draft' | 'open' | 'review' | 'merged' | 'closed', string>,
    pipe: { ok: 'réussi', run: 'en cours', fail: 'échoué', wait: 'en attente', skip: 'ignoré', none: 'aucun' } as Record<'ok' | 'run' | 'fail' | 'wait' | 'skip' | 'none', string>,
    rowMeta: (host: string, repo: string, state: string, agent: string | null, pipe: string, comments: number) =>
      [host, repo, state, ...(agent ? [agent] : []), `pipeline ${pipe}`, `${comments} comm.`].join(' · '),
    openOn: (host: string) => `Ouvrir sur ${host}`,
    tabs: { pipe: "Vue d'ensemble", disc: (n: number) => `Discussion · ${n}`, diff: (n: number) => `Modifications · ${n}`, commits: (n: number) => `Commits · ${n}` },
    description: 'Description', details: 'Détails', author: 'Auteur', reviewers: 'Relecteurs', labels: 'Étiquettes', issue: 'Ticket', approvals: 'Approbations',
    reviewer: { approved: 'approuvé', changes: 'changements demandés', pending: 'attendu' } as Record<'approved' | 'changes' | 'pending', string>,
    pipeline: 'Pipeline', rerun: 'Relancer',
    askFix: (name: string) => `Demander à ${name} de corriger`, openAgent: (name: string) => `Ouvrir ${name}`,
    review: 'Revue',
    reviewSub: (appr: string, open: number) => `${appr} approbation · ${plural(open, `${open} discussion ouverte`, `${open} discussions ouvertes`)}`,
    seeDiscussion: 'Voir la discussion', merge: 'Fusionner', nothing: 'Rien à traiter.',
    discussion: 'Discussion',
    discSub: (open: number, resolved: number) => `${plural(open, `${open} ouvert`, `${open} ouverts`)} · ${plural(resolved, `${resolved} résolu`, `${resolved} résolus`)}`,
    sendAll: (name: string) => `Tout envoyer à ${name}`, noComment: 'Aucun commentaire.',
    addComment: 'Ajouter un commentaire…  (Entrée)', replyPh: 'Répondre…  (Entrée)', resolve: 'Résoudre', resolved: '✓ Résolu',
    line: (n: number) => `ligne ${n}`, fileLine: (file: string, n: number) => `${file} · ligne ${n}`,
    sendThreadTip: "Envoyer ce commentaire à l'agent de la branche",
    files: 'Fichiers', fileCount: (n: number) => plural(n, `${n} fichier`, `${n} fichiers`), noChange: 'Aucune modification.',
    step: (n: number) => `étape ${n}`,
    // What goes to the agent (mockup prfix, prnotes, prask).
    fixText: (ref: string, job: string) => `Le pipeline de ${ref} échoue sur « ${job} ». Lis le job, corrige et pousse.`,
    notesText: (ref: string, notes: readonly string[]) => `Commentaires sur ${ref} : ${notes.join(' / ')}`,
    note: (who: string, where: string | null, text: string) => `${who}${where ? ` (${where})` : ''} : ${text}`,
    threadText: (ref: string, who: string, where: string | null, text: string) => `${ref} · ${who}${where ? ` sur ${where}` : ''} : ${text}`,
    sentTo: (name: string) => `Commentaire envoyé à ${name}`,
    status: (n: number) => `${n} MR/PR`, statusFail: (n: number) => plural(n, `${n} pipeline échoué`, `${n} pipelines échoués`), statusRun: (n: number) => `${n} en cours`,
    statusTip: 'MR et PR suivies',
    loading: 'Chargement…',
    // The states (docs/mockups/ledge-ide-prs-states.html, validated by jde on 2026-11-09).
    missing: (cli: string, machine: string, host: string, kind: string) => `${cli} n’est pas installé sur ${machine} : Ledge ne voit pas les ${kind} de ${host}.`,
    unauth: (cli: string, host: string, machine: string) => `${cli} n’est pas connecté à ${host} sur ${machine}. Dans un terminal de ${machine} :`,
    copy: 'Copier', copied: 'Commande copiée',
    error: (forge: string, machine: string, since: string) => `${forge} sur ${machine} : le relevé échoue depuis ${since}.`,
    retry_at: (time: string) => `Nouvel essai à ${time}.`,
    chipUnknown: (kind: string) => `${kind} ?`,
    chipTip: (status: 'missing' | 'unauthenticated' | 'error', cli: string, host: string, machine: string, kind: string) =>
      `${status === 'missing' ? `${cli} n’est pas installé sur ${machine}` : status === 'unauthenticated' ? `${cli} n’est pas connecté à ${host} sur ${machine}` : `${host} ne se lit pas sur ${machine}`} : Ledge ne sait pas si cette branche a une ${kind}.`,
    asOf: (time: string) => `relevé ${time}`,
    offline: (machine: string, time: string) => `${machine} est hors ligne : MR et PR au relevé de ${time}, sans action possible.`,
    daemonDown: (machine: string, time: string) => `Le daemon de ${machine} ne répond pas : MR et PR au relevé de ${time}. Les actions reviennent avec lui.`,
    outdated: (machine: string) => `Le Ledge de ${machine} est trop ancien pour lire les MR et PR. Mettez-le à jour.`,
    toMerge: 'Pour fusionner',
    ok: { pipeline: 'Pipeline réussi', noCi: 'Pas de CI sur ce dépôt', approved: (g: number, r: number) => `Approuvée (${g}/${r})`, noChanges: 'Aucun changement demandé' },
    blocker: {
      draft: (host: string) => `C’est un brouillon : marquez-la prête sur ${host}.`, not_open: 'Elle est fermée.',
      approvals: (g: number, r: number) => `Il manque une approbation (${g}/${r}).`, changes_requested: (who: string) => `${who} demande des changements.`,
      pipeline_fail: 'Le pipeline a échoué.', pipeline_run: 'Le pipeline tourne encore.', pipeline_wait: 'Le pipeline est en attente.', pipeline_skip: 'Le pipeline a été sauté.', pipeline_not_started: 'Aucun pipeline n’a encore démarré sur le dernier commit.'
    },
    confirm: (ref: string, target: string) => `Fusionner ${ref} dans ${target} ?`, runsOn: (machine: string) => `Ledge lance, sur ${machine} :`,
    merging: 'Fusion…', mergedToast: (ref: string) => `${ref} fusionnée`, cancel: 'Annuler',
    stale: (sha: string) => `La branche a bougé depuis votre lecture (nouveau commit ${sha}). Relisez avant de fusionner.`, reload: 'Relire',
    forgeRefused: (forge: string, reason: string) => `${forge} a refusé la fusion : ${reason}`,
    notPosted: (reason: string) => `Non publié : ${reason}. Votre texte est gardé.`, retry: 'Réessayer',
    resolveFailed: (reason: string) => `Fil non résolu : ${reason}`, rerunFailed: (reason: string) => `Relance refusée : ${reason}`,
    busy: 'une autre action est en cours sur cette MR ou PR', machineOffline: (machine: string) => `${machine} est hors ligne`,
    emptyTitle: 'Aucune MR ni PR ouverte',
    emptyBody: 'Ledge suit les branches des sessions et des sièges. Une MR ou PR ouverte depuis l’une d’elles apparaît ici.',
    emptyUnread: 'Ledge ne peut lire aucune forge pour l’instant : voir ci-dessus.',
    prKind: { github: 'PR', gitlab: 'MR' } as Record<'github' | 'gitlab', string>
  },
  // Routines (spec 2026-11-23-routines-design, docs/mockups/ledge-routines.html: cards 1-14, 19-24), tutoiement as the routine cards had it.
  routines: {
    view: 'Routines', add: 'Nouvelle routine', newTitle: 'Nouvelle routine',
    sub: 'Ledge réveille une session à heures fixes et lui tape un prompt. Les heures sont celles de ce PC.',
    tzFoot: (zone: string) => `Heures de ce PC · ${zone}`,
    groups: { recurring: 'Récurrentes', once: 'Uniques', paused: 'En pause', past: 'Passées' } as Record<'recurring' | 'once' | 'paused' | 'past', string>,
    groupHead: (label: string, n: number) => `${label} · ${n}`,
    every2: '1 sem. sur 2', oneShot: 'unique',
    proposed: (who: string, n: number) => `Proposées ensemble par ${who} · ${n}`, ofN: (i: number, n: number) => `${i} sur ${n}`,
    pending: 'Attend ton accord', late: 'en retard', lateLong: (_slot: string, at: string) => `partie à ${at} au réveil`,
    runNow: 'Lancer maintenant', pause: 'Pause', resume: 'Reprendre', retry: 'Relancer', more: 'Plus d’actions', openSession: 'Ouvrir la session', del: 'Supprimer…',
    emptyTitle: 'Aucune routine', emptySide: 'Une routine réveille une session à heures fixes et lui donne un prompt.',
    connecting: 'Connexion au daemon local…', offlineShort: 'Daemon local hors ligne : rien ne part.',
    state: { enabled: 'Active', paused: 'En pause', pending: 'Attend ton accord', done: 'Passée' } as Record<'enabled' | 'paused' | 'pending' | 'done', string>,
    wakes: 'Réveille', inDir: 'dans',
    st: { working: 'Au travail', idle: 'Disponible', off: 'Arrêtée · sera reprise' } as Record<'working' | 'idle' | 'off', string>,
    // The states the mockup does not draw, in the phone's words (design-ux, point 4).
    stMore: { approval: 'Ton accord', question: 'Une question', error: 'Erreur', starting: 'Démarrage' } as Record<'approval' | 'question' | 'error' | 'starting', string>,
    // Card 28: one title per machine, the Machine field, a routine's tab once it was deleted elsewhere.
    machine: 'Machine', gone: 'Cette routine n’existe plus : elle a été supprimée ailleurs.', closeTab: 'Fermer l’onglet',
    runs: 'Tirs', nextRuns: 'Prochains', pastRuns: 'Derniers', config: 'Configuration',
    noneUntil: 'aucun tant qu’elle n’est pas activée', noneWhilePaused: 'aucun tant qu’elle est en pause', never: 'jamais partie',
    out: { delivered: 'remise', resumed: 'reprise, puis remise', launched: 'lancée', failed: 'échouée' } as Record<'delivered' | 'resumed' | 'launched' | 'failed', string>,
    today: 'aujourd’hui', tomorrow: 'demain', yesterday: 'hier',
    dirty: 'Modifications non enregistrées', discard: 'Annuler les modifications', save: 'Enregistrer', create: 'Créer la routine', cancel: 'Annuler',
    closeSave: 'Enregistrer', closeDiscard: 'Ne pas enregistrer',
    pendBanner: (who: string, at: string) => `${who} demande à programmer cette routine (${at}). Elle ne partira qu’une fois activée.`,
    pendEditHint: 'Tu peux la corriger avant de l’activer : Activer enregistre tes modifications.',
    activate: 'Activer', refuse: 'Refuser',
    editAsk: (who: string) => `${who} veut modifier cette routine`, editOld: 'Jusqu’à ta réponse, la routine garde ses anciennes heures.',
    failBanner: (slot: string, why: string) => `Le tir de ${slot} n’a pas pu partir : ${why}`, failHint: 'Corrige le champ entouré ci-dessous, puis relance.',
    delQ: (name: string) => `Supprimer la routine « ${name} » ?`,
    delWhy: (session: string) => `${session} ne sera plus réveillée par cette routine. La session elle-même reste, avec sa conversation.`, delGo: 'Supprimer',
    waiting: (s: string) => `attend que ${s} soit libre…`, starting: (s: string) => `${s} redémarre…`,
    toastRun: (r: string, s: string) => `« ${r} » remise à ${s}.`, toastResumed: (r: string, s: string) => `${s} reprise, « ${r} » remise.`,
    toastLaunched: (r: string, s: string) => `${s} lancée, « ${r} » remise.`,
    toastFailed: (r: string, why: string) => `« ${r} » n’a pas pu partir : ${why}`, see: 'Voir',
    pastPill: 'Passée', ranOn: (d: string, o: string) => `Partie le ${d} · ${o}`, again: 'Programmer à nouveau…', forget: 'Retirer de l’historique',
    readonly: 'Une routine passée ne se modifie plus : « Programmer à nouveau… » en crée une nouvelle à partir de celle-ci.',
    groupBanner: (who: string, n: number, at: string) => `${who} propose ${n} routines uniques ensemble (${at}).`,
    groupBannerHint: 'Tu peux les activer toutes, ou les régler une par une ici.',
    activateAll: (n: number) => `Activer les ${n}`, refuseAll: (n: number) => `Refuser les ${n}`, activateThis: 'Activer celle-ci',
    // Card 32: an approval refused because a session changed the routine since it was shown.
    stale: (name: string) => `« ${name} » a changé depuis que tu l’as ouverte : relis-la avant d’activer.`, refuseThis: 'Refuser celle-ci', drop: 'Retirer de la proposition',
    days: { mon: 'lun', tue: 'mar', wed: 'mer', thu: 'jeu', fri: 'ven', sat: 'sam', sun: 'dim' } as Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', string>,
    // A single day opening a line, before its time (card 21: « jeu. 16:00 · 1 sem. sur 2 »).
    dayLead: { mon: 'lun.', tue: 'mar.', wed: 'mer.', thu: 'jeu.', fri: 'ven.', sat: 'sam.', sun: 'dim.' } as Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', string>,
    letters: ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as readonly string[],
    monfri: 'lun–ven', daily: 'tous les jours',
    week: (n: number, from: string, to: string) => `semaine ${n}, du ${from} au ${to}`,
    clockTip: (r: string, next: string) => `Routine « ${r} » · prochain tir ${next}`, clockTipN: (n: number, next: string) => `${n} routines · prochain tir ${next}`,
    form: {
      name: 'Nom', nameHint: 'Unique pour une même session.', session: 'Session', existing: 'Une session existante', existingHint: 'Retrouvée par son nom et son dossier, même après une relève.',
      new: 'Une nouvelle session', newHint: 'Lancée dans son dossier au premier tir, puis reprise à chaque tir.', pickSession: 'Choisir une session…',
      sName: 'Nom de la session', dir: 'Dossier', browse: 'Parcourir…', tool: 'Outil', model: 'Modèle', modelDefault: 'par défaut de l’outil',
      kind: 'Type', recurring: 'Récurrente', once: 'Unique',
      times: 'Heures', addTime: 'Ajouter une heure', days: 'Jours', presetWeek: 'Lun–ven', presetDaily: 'Tous les jours',
      frequency: 'Fréquence', weekly: 'Chaque semaine', biweekly: 'Toutes les deux semaines',
      anchor: 'Semaine de référence', anchorHint: (week: string) => `La semaine de cette date compte : ${week}. Puis une semaine sur deux.`,
      dates: 'Dates', addDate: 'Ajouter une date', onceHint: 'Une fois tous ses moments passés, la routine quitte la liste et rejoint « Passées ».',
      preview3: 'Les 3 prochains passages', previewHint: 'Calculés par Ledge à partir de ce que tu as saisi, avant d’enregistrer.',
      previewShift: 'Décalé d’une semaine par rapport à ce qui est enregistré (Tirs ci-dessus).',
      catch: 'Créneau manqué', catchOnce: 'Au réveil, une fois', catchOnceHint: 'PC éteint ou en veille : au retour, la routine part une fois, pour le dernier créneau manqué.',
      catchSkip: 'L’ignorer', catchSkipHint: 'Les créneaux manqués sont perdus ; la routine attend le suivant.',
      prompt: 'Prompt', promptPh: 'Ce que Ledge tapera dans la session à chaque tir…', vars: 'Insérer :', vSlot: 'heure du créneau', vDate: 'date du jour', vLast: 'heure du tir précédent',
      previewAt: (h: string) => `Aperçu, tir de ${h} :`
    },
    err: {
      name: (session: string, name: string) => `${session} a déjà une routine « ${name} ».`, times: 'Au moins une heure.', days: 'Au moins un jour.',
      dir: 'Ce dossier n’existe pas sur ce PC.', dirExisting: 'Le dossier de cette session n’existe plus sur ce PC.', dup: (h: string) => `${h} est déjà dans la liste.`,
      past: 'Ce moment est déjà passé.',
      outdatedGroup: 'Le Ledge de cette machine est trop ancien pour activer ou refuser un groupe : mets-le à jour. Rien n’a changé.',
      outdated: 'Le Ledge de cette machine est trop ancien pour cette action : mets-le à jour. Rien n’a changé.',
      // Card 28: a text under each field in error, and the front's text for each field the daemon refuses (ff7a19c2).
      nameInvalid: 'Nom invalide : lettres, chiffres, point, tiret et tiret bas seulement.', session: 'Choisis une session.', sessionName: 'Donne un nom à la session.', prompt: 'Le prompt est vide.',
      date: 'Au moins une date.', anchor: 'Choisis la semaine de référence.', tz: (tz: string) => `Fuseau horaire inconnu : ${tz}.`,
      unreachable: 'Cette session ne répond pas.', notLedge: 'Cette session n’est pas suivie par Ledge.',
      tool: (tool: string) => `Outil absent sur ce PC : ${tool}.`, model: (tool: string, model: string) => `Modèle inconnu pour ${tool} : ${model}.`
    },
    // A failed run's reason built from its `field` (mockup T.failNoDir, T.failNoTool), so it reads in the screen's language.
    why: { cwd: (dir: string) => `dossier introuvable : ${dir}`, tool: (tool: string) => `outil absent : ${tool}`, timeout: 'pas tapée en 30 min (session occupée)' },
  },
  /** « Ouvrir les maquettes » (docs/mockups/ledge-ouvrir-maquettes.html, A everywhere; card 7, and design-ux's answers of 19:33Z for the
   *  preview's « Page | Captures » and its « Introuvable »). No personal turn: the same words in a session and in Missions. */
  mockups: {
    tab: 'Maquettes',
    listTitle: (session: string) => `▣ Maquettes · ${session}`, pill: (n: number) => `Maquettes : ${n} · à côté, dans un groupe lié`,
    fromSession: 'De cette session', fromProject: 'Du projet · docs/mockups/', recent: 'les plus récentes', seeAll: 'Voir toutes',
    source: { session: 'écrite dans cette session', project: 'du projet', evidence: (seat: string) => `preuve de ${seat}` },
    kind: { html: 'HTML', png: 'PNG', canvas: 'TOILE' },
    openLedge: 'Ouvrir dans Ledge', browser: 'Navigateur', copy: 'Copier le chemin', openBrowser: 'Ouvrir dans le navigateur',
    copied: (p: string) => `Chemin copié : ${p}`,
    shots: (n: number) => (n === 1 ? '1 capture' : `${n} captures`),
    page: 'Page', shotsTab: (n: number) => `Captures · ${n}`, shotOf: (i: number, n: number) => `${i} / ${n}`,
    prevMockup: 'Maquette précédente', nextMockup: 'Maquette suivante', prevShot: 'Capture précédente', nextShot: 'Capture suivante',
    notAlone: 'ne s’ouvre pas seule',
    canvasTitle: 'Cette toile ne s’ouvre pas seule',
    canvasBody: 'Elle a besoin de son lecteur, support.js, qui n’est pas dans le dépôt. Ledge ne peut pas l’afficher.',
    canvasShots: (n: number) => (n === 1 ? '1 capture à côté d’elle :' : `${n} captures à côté d’elle :`),
    seeShots: 'Voir les captures', openFolder: 'Ouvrir le dossier', openExport: 'Ouvrir l’export', exportNext: 'Un export HTML est à côté d’elle.',
    folderFailed: (reason: string) => `Le dossier n’a pas pu s’ouvrir : ${reason}`,
    missing: 'Introuvable', missingWhy: 'déplacée ou supprimée',
    on: (machine: string) => `sur ${machine}`, elsewhere: (machine: string) => `Elle est sur ${machine} : Ledge ne peut pas l’afficher ici.`,
    goneTitle: 'Introuvable', goneBody: 'Cette maquette a été déplacée ou supprimée.',
    browserFailed: (reason: string) => `Le navigateur n’a pas pu s’ouvrir : ${reason}`,
    windowsSilent: 'Windows ne répond pas.',
    when: {
      now: 'à l’instant', minutes: (n: number) => `il y a ${n} min`,
      today: (time: string) => `aujourd’hui, ${time}`, yesterday: (time: string) => `hier, ${time}`, day: (day: string, time: string) => `${day}, ${time}`
    }
  }
};
