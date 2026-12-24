// Panneau Studio de la vision : lire le texte d'une image avec tesseract, ou la
// faire décrire par un modèle de vision servi sur la machine.
(function () {
  "use strict";

  // ── Le gabarit du panneau ─────────────────────────────────────────────────
  // Rendu dans le document, avec les seules classes de l'application : le
  // thème clair ou sombre s'applique sans rien recopier. Le texte passe par
  // `textContent`, jamais par du HTML assemblé.

  /** Les propriétés de style se posent une à une, jamais par l'attribut
   *  `style` : la politique de sécurité de l'application peut le bloquer. */
  function poser(noeud, styles) {
    for (const [cle, valeur] of Object.entries(styles || {})) noeud.style[cle] = valeur;
    return noeud;
  }

  function el(balise, attributs, enfants, styles) {
    const noeud = document.createElement(balise);
    for (const [cle, valeur] of Object.entries(attributs || {})) {
      if (valeur === false || valeur == null) continue;
      noeud.setAttribute(cle, valeur === true ? "" : String(valeur));
    }
    noeud.append(...(enfants || []));
    return poser(noeud, styles);
  }

  function pont() {
    return window.locaryn || window.LocarynPluginAPI || null;
  }

  function texteErreur(e) {
    return String((e && e.message) || e)
      .replace(/^Error:\s*/, "")
      .replace(/^JSON-RPC error: code=-?\d+, message=/, "");
  }

  /** Appeler un outil du morph ; sa réponse arrive en texte JSON. */
  async function appeler(outil, entree) {
    const api = pont();
    if (!api || !api.invokeExtensionTool) {
      throw new Error("L'application ne répond pas à ce panneau. Rouvrez le Studio.");
    }
    const brut = await api.invokeExtensionTool(outil, entree || {});
    if (typeof brut !== "string") return brut;
    try {
      return JSON.parse(brut);
    } catch (_) {
      // Un outil peut aussi rendre un message en clair : c'est lui qu'on montre.
      throw new Error(brut || "Réponse vide.");
    }
  }

  function bloc(titre, enfants) {
    const tete = titre ? [el("h3", { class: "locaryn-gen-label" }, [titre], { margin: "0" })] : [];
    return el("section", { class: "locaryn-gen-block" }, [...tete, ...enfants]);
  }

  function indication(texte) {
    return el("p", { class: "locaryn-field-hint" }, texte ? [texte] : []);
  }

  function champ(libelle, controle, aide) {
    const enfants = [el("label", { class: "locaryn-field-label", for: controle.id }, [libelle]), controle];
    if (aide) enfants.push(indication(aide));
    return el("div", { class: "locaryn-field" }, enfants, { minWidth: "0" });
  }

  function bouton(texte, genre, action) {
    const b = el("button", { type: "button", class: genre === "principal" ? "locaryn-btn-primary" : "locaryn-btn-ghost" }, [texte], {
      minHeight: "40px",
    });
    b.addEventListener("click", action);
    return b;
  }

  /** Deux colonnes dès que la place mesurée le permet, une seule sinon. */
  function colonnes(gauche, droite, seuil, largeurMax) {
    const grille = el("div", {}, [gauche, droite], {
      display: "grid",
      alignItems: "start",
      gap: "16px",
      width: "100%",
      maxWidth: largeurMax || "none",
      gridTemplateColumns: "minmax(0,1fr)",
    });
    new ResizeObserver(() => {
      const voulu = grille.getBoundingClientRect().width >= seuil ? "minmax(0,1fr) minmax(0,1fr)" : "minmax(0,1fr)";
      if (grille.style.gridTemplateColumns !== voulu) grille.style.gridTemplateColumns = voulu;
    }).observe(grille);
    return grille;
  }

  /** La zone de résultat : vide, en cours, en erreur ou remplie. */
  function zoneResultat(titre, vide) {
    const contenu = el("div", { "aria-live": "polite" }, [], { display: "flex", flexDirection: "column", gap: "12px", minWidth: "0" });
    const noeud = bloc(titre, [contenu]);
    let horloge = 0;
    const montrer = (enfants) => {
      clearInterval(horloge);
      contenu.replaceChildren(...enfants);
    };
    const zone = {
      noeud: noeud,
      vider: () => montrer([indication(vide)]),
      erreur: (e) => montrer([el("div", { class: "locaryn-gen-error", role: "alert" }, [texteErreur(e)], { overflowWrap: "anywhere" })]),
      remplir: montrer,
      /** L'attente dit depuis combien de temps : un moteur local peut être lent. */
      attendre: (texte) => {
        const depart = Date.now();
        const secondes = el("span", { "aria-hidden": "true" });
        montrer([el("p", { class: "locaryn-field-hint", role: "status" }, [texte, secondes])]);
        horloge = setInterval(() => {
          if (!secondes.isConnected) return clearInterval(horloge);
          secondes.textContent = " " + Math.floor((Date.now() - depart) / 1000) + " s";
        }, 1000);
      },
    };
    zone.vider();
    return zone;
  }

  /** Un bouton qui lance un travail : désactivé tant qu'il manque une saisie,
   *  et pendant le travail. L'échec s'affiche dans la zone de résultat. */
  function lancer(b, zone, attente, pret, travail) {
    let occupe = false;
    const libelle = b.textContent;
    const actualiser = () => {
      b.disabled = occupe || !pret();
      b.textContent = occupe ? attente : libelle;
    };
    b.addEventListener("click", async () => {
      if (occupe || !pret()) return;
      occupe = true;
      actualiser();
      zone.attendre(attente);
      try {
        zone.remplir(await travail());
      } catch (e) {
        console.warn("[panneau]", e);
        zone.erreur(e);
      } finally {
        occupe = false;
        actualiser();
      }
    });
    actualiser();
    return actualiser;
  }

  function boutonCopier(texte) {
    return bouton("Copier", "discret", async (ev) => {
      const b = ev.currentTarget;
      try {
        await navigator.clipboard.writeText(texte);
        b.textContent = "Copié";
      } catch (e) {
        console.warn("[panneau] copie :", e);
        b.textContent = "Copie refusée";
      }
      setTimeout(() => (b.textContent = "Copier"), 1600);
    });
  }

  function texteRendu(texte) {
    return el("div", {}, [texte], { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: "1.6", fontSize: "var(--text-base)" });
  }

  /** Un chemin de fichier : saisi, ou choisi si l'application le propose. */
  function champFichier(id, libelle, exemple, extensions, change) {
    const saisie = el("input", { class: "locaryn-input", id: id, type: "text", placeholder: exemple, spellcheck: "false" }, [], { minWidth: "0" });
    saisie.addEventListener("input", change);
    const ligne = el("div", { class: "locaryn-field-row" }, [saisie]);
    const api = pont();
    if (api && api.files && typeof api.files.pick === "function") {
      ligne.append(
        bouton("Choisir…", "discret", async () => {
          try {
            const chemin = await api.files.pick({ label: libelle, extensions: extensions });
            if (!chemin) return;
            saisie.value = chemin;
            change();
          } catch (e) {
            console.warn("[panneau] choix du fichier :", e);
            if (api.ui && api.ui.showToast) api.ui.showToast("Choix du fichier impossible : " + texteErreur(e), "error");
          }
        }),
      );
    }
    const champComplet = el("div", { class: "locaryn-field" }, [el("label", { class: "locaryn-field-label", for: id }, [libelle]), ligne], { minWidth: "0" });
    return { noeud: champComplet, saisie: saisie };
  }

  // ── Vision ────────────────────────────────────────────────────────────────
  const IMAGES = ["png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff"];

  class LocarynVisionOcrPanel extends HTMLElement {
    connectedCallback() {
      if (this.firstChild) return;
      this.style.display = "block";
      const zone = zoneResultat("Résultat", "Le texte lu ou la description de l'image s'affichera ici.");
      const etat = indication("Vérification des moteurs…");
      const actualiser = [];
      const maj = () => actualiser.forEach((f) => f());
      const image = champFichier("vo-image", "Image", "D:\\Scans\\facture.png", IMAGES, maj);
      const question = el("input", { class: "locaryn-input", id: "vo-question", type: "text", placeholder: "Que montre cette image ?" });
      const pret = () => image.saisie.value.trim() !== "";

      const lire = bouton("Lire le texte", "principal", () => {});
      actualiser.push(
        lancer(lire, zone, "Lecture en cours…", pret, async () => {
          const r = await appeler("ocr_extract_text", { image_path: image.saisie.value.trim() });
          if (!r || !r.extracted_text) return [indication("Aucun texte trouvé dans cette image.")];
          return [
            texteRendu(r.extracted_text),
            indication(r.words + " mots, langues " + r.languages + ", confiance moyenne " + Math.round(r.confidence * 100) + " %"),
            el("div", { class: "locaryn-field-actions" }, [boutonCopier(r.extracted_text)]),
          ];
        }),
      );
      const decrire = bouton("Décrire l'image", "discret", () => {});
      actualiser.push(
        lancer(decrire, zone, "Description en cours…", pret, async () => {
          const entree = { image_path: image.saisie.value.trim() };
          if (question.value.trim()) entree.question = question.value.trim();
          const r = await appeler("describe_image", entree);
          if (!r || !r.description) throw new Error("Le modèle n'a rien décrit.");
          return [texteRendu(r.description), indication("Modèle : " + r.model), el("div", { class: "locaryn-field-actions" }, [boutonCopier(r.description)])];
        }),
      );

      const saisie = bloc("", [
        image.noeud,
        champ("Question (pour la description)", question),
        el("div", { class: "locaryn-field-actions" }, [lire, decrire]),
        etat,
      ]);
      this.append(colonnes(saisie, zone.noeud, 760, "1280px"));
      void this.verifier(etat);
    }

    /** Ce qui manque se dit avant le premier essai, pas après un échec. */
    async verifier(etat) {
      try {
        const r = await appeler("list_vision_models");
        const ocr = r.tesseract_available
          ? "Lecture du texte : tesseract est installé (" + ((r.ocr_languages || []).join(", ") || "langues inconnues") + ")."
          : "Lecture du texte : tesseract n'est pas installé sur cette machine.";
        const modeles = r.vision_models || [];
        const vision = modeles.length
          ? "Description : " + modeles.length + (modeles.length > 1 ? " modèles de vision installés." : " modèle de vision installé.")
          : "Description : aucun modèle de vision installé.";
        etat.textContent = ocr + " " + vision;
      } catch (e) {
        console.warn("[vision] état des moteurs :", e);
        etat.textContent = "État des moteurs inconnu : " + texteErreur(e);
      }
    }
  }

  if (!customElements.get("locaryn-vision-ocr-panel")) {
    customElements.define("locaryn-vision-ocr-panel", LocarynVisionOcrPanel);
  }
})();
