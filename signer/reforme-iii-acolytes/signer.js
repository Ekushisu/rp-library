/* Page de signature en ligne (moteur/outils/publication/signer.py) : affiche le parchemin (pdf.js), pose dans chaque
   case l'image qu'on y apporte, détourée de son fond si l'on veut, écrit les champs, et fabrique le PDF signé dans le
   navigateur (pdf-lib, fontkit). Rien n'est envoyé : le signataire télécharge le PDF et le rend lui-même.
   Positions en points PDF depuis le coin haut gauche de la page (cases.json).
   Le PDF dit lui-même ce qu'il porte, en JSON dans son champ « sujet » : la place de ses cases (posée par signer.py),
   et pour chaque signature la case, le rectangle de l'image et les champs écrits (`signatures`), plus les champs
   communs (`communs`). signer.py --verser y relit les signatures nouvelles, même si la composition a changé depuis.
   Une case déjà signée se signe encore : posée à côté de la signature en place, la nouvelle s'y ajoute ; posée dessus,
   elle la remplace (c'est signer.py qui en juge, au versement).
   La page place donc ses cases d'après le PDF ouvert, et non d'après cases.json, dès qu'il le dit : un parchemin signé
   sur une composition plus ancienne se rouvre et se signe à la bonne place. Il dit aussi de quel acte il est (`acte`).
   Les mots clés « signe:<case> » restent, pour les PDF des premières versions de la page. */
(async function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var etat = $('etat'), pagesEl = $('pages'), panneau = $('panneau'), telecharger = $('telecharger');
  pdfjsLib.GlobalWorkerOptions.workerSrc = '../vendor/pdf.worker.min.js';

  var conf = await (await fetch('cases.json')).json();
  var octets = new Uint8Array(await (await fetch('document.pdf')).arrayBuffer());
  var police = await (await fetch('police.ttf')).arrayBuffer();
  var nomFichier = conf.slug + '-signe.pdf';
  var LP = conf.page_pt[0], HP = conf.page_pt[1];   // taille de la page du PDF ouvert, en points (voir afficher)
  var cases = conf.cases, champsCommuns = conf.champs;   // les cases et les champs, à la place que dit le PDF ouvert
  var CORPS = 9.5;                       // corps des champs, en points
  var poses = {};                        // id de case → { source, fond, tolerance, taille, x, y, w, h, png, url, champs }
  var communs = {};                      // champs communs (date) → texte
  var existants = {};                    // champs communs déjà écrits dans le PDF ouvert
  var signees = new Set();
  function lireMeta(pdf) {
    try { var s = (pdf.getSubject() || '').trim(), m = s.charAt(0) === '{' ? JSON.parse(s) : {}; return m && typeof m === 'object' ? m : {}; }
    catch (e) { return {}; }
  }
  var courante = null;
  var feuilles = [];

  var pc = function (v, total) { return (v / total * 100) + '%'; };
  function placer(el, r) { el.style.left = pc(r[0], LP); el.style.top = pc(r[1], HP); el.style.width = pc(r[2], LP); el.style.height = pc(r[3], HP); }

  // ---------- affichage du parchemin ----------
  async function afficher() {
    etat.textContent = 'Chargement du parchemin…';
    var pdf = await PDFLib.PDFDocument.load(octets, { updateMetadata: false });
    var meta = lireMeta(pdf);
    signees = new Set(((pdf.getKeywords() || '').match(/signe:[a-z0-9-]+/g) || []).map(function (s) { return s.slice(6); })
      .concat((meta.signatures || []).map(function (s) { return s.c; })));
    existants = meta.communs || {};
    var taille = pdf.getPage(0).getSize(); LP = taille.width; HP = taille.height;
    // le PDF ouvert dit où sont ses cases : il peut être d'une composition plus ancienne que la page
    var geo = meta.cases ? meta : null, gc = (geo && geo.champs) || {};
    cases = conf.cases.map(function (c) {
      if (!geo) return c;
      var g = geo.cases[c.id];
      return g ? Object.assign({}, c, { page: g.p, place: g.r, champs: c.champs.map(function (ch) {
        return gc[ch.id] ? Object.assign({}, ch, { rect: gc[ch.id].r }) : null; }).filter(Boolean) }) : null;
    }).filter(Boolean);
    champsCommuns = conf.champs.map(function (ch) {
      if (!geo) return ch;
      return gc[ch.id] ? Object.assign({}, ch, { page: gc[ch.id].p, rect: gc[ch.id].r }) : null;
    }).filter(Boolean);
    $('bloc-date').hidden = !champsCommuns.length;
    if (champsCommuns.length) {                         // la date déjà portée par le parchemin
      $('libelle-date').textContent = champsCommuns[0].libelle;
      $('date').value = existants[champsCommuns[0].id] || '';
      champsCommuns.forEach(function (ch) { communs[ch.id] = $('date').value; });
    }
    var doc = await pdfjsLib.getDocument({ data: octets.slice() }).promise;
    pagesEl.innerHTML = ''; feuilles = [];
    var largeur = Math.min(pagesEl.clientWidth - 16, 820), dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (var i = 0; i < doc.numPages; i++) {
      var page = await doc.getPage(i + 1);
      var vp = page.getViewport({ scale: largeur / page.getViewport({ scale: 1 }).width * dpr });
      var feuille = document.createElement('div'); feuille.className = 'feuille'; feuille.style.maxWidth = largeur + 'px';
      var canvas = document.createElement('canvas'); canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      feuille.appendChild(canvas); pagesEl.appendChild(feuille); feuilles.push(feuille);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    }
    dessiner();
    var faites = cases.filter(function (c) { return signees.has(c.id); }).map(function (c) { return c.libelle; });
    etat.textContent = faites.length ? 'Déjà signé : ' + faites.join(', ') + '.' : 'Touchez votre case pour signer.';
  }

  // ---------- cases, images posées et textes ----------
  function dessiner() {
    feuilles.forEach(function (f) { f.querySelectorAll('.case, .pose, .texte').forEach(function (e) { e.remove(); }); });
    cases.forEach(function (c) {
      var f = feuilles[c.page], p = poses[c.id];
      if (!f) return;
      var b = document.createElement('button');
      b.className = 'case' + (signees.has(c.id) && !p ? ' signee' : '') + (p && p.png ? ' posee' : '') + (courante === c ? ' active' : '');
      b.textContent = signees.has(c.id) && !p ? 'Signée · ' + c.libelle : 'Signer ici · ' + c.libelle;
      b.setAttribute('aria-label', b.textContent);
      placer(b, c.place);
      b.onclick = function () { ouvrir(c, b); };
      f.appendChild(b);
      if (p && p.png) {
        var im = document.createElement('img'); im.className = 'pose' + (courante === c ? ' active' : ''); im.src = p.url; im.alt = '';
        placer(im, [p.x, p.y, p.w, p.h]); glisser(im, c, f); f.appendChild(im);
      }
      c.champs.forEach(function (ch) { texte(f, p && p.champs[ch.id], ch.rect); });
    });
    // un champ commun n'est redessiné que s'il change : celui du PDF ouvert y est déjà écrit
    champsCommuns.forEach(function (ch) { if (feuilles[ch.page] && communs[ch.id] !== existants[ch.id]) texte(feuilles[ch.page], communs[ch.id], ch.rect); });
    telecharger.disabled = !Object.keys(poses).some(function (k) { return poses[k].png; }) &&
      !Object.keys(communs).some(function (k) { return communs[k] && communs[k] !== existants[k]; }) &&
      !Object.keys(poses).some(function (k) { return Object.values(poses[k].champs).some(Boolean); });
  }

  function texte(f, valeur, r) {
    if (!valeur) return;
    var t = document.createElement('span'); t.className = 'texte'; t.textContent = valeur;
    t.style.left = pc(r[0] + 1, LP);
    t.style.fontSize = 'calc(100cqw * ' + (taillePolice(valeur, r[2]) / LP) + ')';
    t.style.bottom = pc(HP - (r[1] + r[3]) + 1.5, HP);
    f.appendChild(t);
  }
  var mesureur = null;
  function taillePolice(valeur, largeur) {           // le texte se resserre s'il dépasse le pointillé
    if (!mesureur) { mesureur = document.createElement('canvas').getContext('2d'); }
    var s = CORPS;
    while (s > 6) { mesureur.font = s + 'px "Police des champs"'; if (mesureur.measureText(valeur).width <= largeur + 4) break; s -= 0.5; }
    return s;
  }

  // ---------- glisser une image posée ----------
  function glisser(im, c, f) {
    im.addEventListener('pointerdown', function (e) {
      e.preventDefault(); im.setPointerCapture(e.pointerId);
      var p = poses[c.id], x0 = e.clientX, y0 = e.clientY, px = p.x, py = p.y, k = LP / f.clientWidth;
      function bouge(ev) { p.x = px + (ev.clientX - x0) * k; p.y = py + (ev.clientY - y0) * k; placer(im, [p.x, p.y, p.w, p.h]); }
      function fin() { im.removeEventListener('pointermove', bouge); im.removeEventListener('pointerup', fin); if (courante !== c) ouvrir(c); }
      im.addEventListener('pointermove', bouge); im.addEventListener('pointerup', fin);
    });
  }

  // ---------- panneau d'une case ----------
  function ouvrir(c, el) {
    var haut = el ? el.getBoundingClientRect().top : null;   // mesuré avant `dessiner`, qui remplace les boutons
    courante = c;
    var p = poses[c.id] || (poses[c.id] = { champs: {}, taille: 100, tolerance: 45, fond: false });
    $('p-titre').textContent = c.libelle;
    $('p-qualite').textContent = c.qualite || '';
    $('p-deja').hidden = !signees.has(c.id);           // plusieurs peuvent signer dans une même case : voir `couvre`, signer.py
    $('p-fond').checked = p.fond; $('p-tolerance').value = p.tolerance; $('p-taille').value = p.taille;
    $('l-tolerance').hidden = !p.fond;
    apercu();
    var zone = $('p-champs'); zone.innerHTML = '';
    c.champs.forEach(function (ch) {
      var l = document.createElement('label'); l.textContent = ch.libelle;
      var inp = document.createElement('input'); inp.type = 'text'; inp.value = p.champs[ch.id] || ''; inp.autocomplete = 'off';
      inp.oninput = function () { p.champs[ch.id] = inp.value; dessiner(); };
      l.appendChild(inp); zone.appendChild(l);
    });
    panneau.hidden = false;
    dessiner();
    // sur téléphone, le panneau couvre le bas de l'écran : la case remonte en haut pour rester visible
    if (haut !== null && matchMedia('(max-width: 760px)').matches) window.scrollBy({ top: haut - 60, behavior: 'smooth' });
  }
  function fermer() {
    if (courante && poses[courante.id] && !poses[courante.id].png && !Object.values(poses[courante.id].champs).some(Boolean)) delete poses[courante.id];
    courante = null; panneau.hidden = true; dessiner();
  }
  function apercu() {
    var p = courante && poses[courante.id], z = $('p-apercu');
    z.innerHTML = p && p.url ? '<img alt="">' : '<span>Aucune image</span>';
    if (p && p.url) z.firstChild.src = p.url;
  }
  $('p-fermer').onclick = fermer;
  $('p-ok').onclick = fermer;
  $('p-retirer').onclick = function () { if (courante) delete poses[courante.id]; fermer(); };

  $('p-image').onchange = async function () {
    var f = this.files[0]; this.value = '';
    if (!f || !courante) return;
    var p = poses[courante.id];
    try { p.source = await lire(f); } catch (e) { alert("Cette image n'a pas pu être lue."); return; }
    p.fond = p.source.opaque;                          // une image sans transparence a sans doute un fond à retirer
    $('p-fond').checked = p.fond; $('l-tolerance').hidden = !p.fond;
    p.w = 0;                                            // placement par défaut au premier traitement
    await traiter(p, courante);
  };
  $('p-fond').onchange = function () { var p = poses[courante.id]; p.fond = this.checked; $('l-tolerance').hidden = !p.fond; if (p.source) traiter(p, courante); };
  var attente = null;
  $('p-tolerance').oninput = function () {
    var p = poses[courante.id]; p.tolerance = +this.value;
    clearTimeout(attente); attente = setTimeout(function () { if (p.source) traiter(p, courante); }, 120);
  };
  $('p-taille').oninput = function () {
    var p = poses[courante.id]; if (!p.png) { p.taille = +this.value; return; }
    var cx = p.x + p.w / 2, bas = p.y + p.h, k = +this.value / p.taille;
    p.taille = +this.value; p.w *= k; p.h *= k; p.x = cx - p.w / 2; p.y = bas - p.h; dessiner();
  };

  // ---------- image : lecture, fond, recadrage ----------
  async function lire(fichier) {
    var bm = await createImageBitmap(fichier);
    var k = Math.min(1, 1400 / Math.max(bm.width, bm.height));
    var c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    var g = c.getContext('2d'); g.drawImage(bm, 0, 0, c.width, c.height);
    var d = g.getImageData(0, 0, c.width, c.height), transp = 0;
    for (var i = 3; i < d.data.length; i += 16) if (d.data[i] < 250) transp++;
    return { data: d, opaque: transp / (d.data.length / 16) < 0.02 };
  }
  function couleurDuFond(d) {                          // médiane des pixels du pourtour
    var w = d.width, h = d.height, m = Math.max(1, Math.round(Math.min(w, h) * 0.02)), r = [], g = [], b = [];
    for (var y = 0; y < h; y += 2) for (var x = 0; x < w; x += 2) {
      if (x >= m && x < w - m && y >= m && y < h - m) continue;
      var i = (y * w + x) * 4; r.push(d.data[i]); g.push(d.data[i + 1]); b.push(d.data[i + 2]);
    }
    var med = function (t) { t.sort(function (a, z) { return a - z; }); return t[t.length >> 1]; };
    return [med(r), med(g), med(b)];
  }
  async function traiter(p, c) {
    var src = p.source.data, w = src.width, h = src.height, px = new Uint8ClampedArray(src.data);
    if (p.fond) {
      var f = couleurDuFond(src), tol = p.tolerance, doux = 30;
      for (var i = 0; i < px.length; i += 4) {
        var dr = px[i] - f[0], dg = px[i + 1] - f[1], db = px[i + 2] - f[2];
        var a = Math.min(1, Math.max(0, (Math.sqrt(dr * dr + dg * dg + db * db) - tol) / doux));
        px[i + 3] = Math.round(px[i + 3] * a);
      }
    }
    var x0 = w, y0 = h, x1 = -1, y1 = -1;              // recadrer sur ce qui reste visible
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 12) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) { alert("Il ne reste rien de l'image : baissez la tolérance du fond."); return; }
    var c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
    c1.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
    var cw = x1 - x0 + 1, ch = y1 - y0 + 1, c2 = document.createElement('canvas'); c2.width = cw; c2.height = ch;
    c2.getContext('2d').drawImage(c1, x0, y0, cw, ch, 0, 0, cw, ch);
    p.url = c2.toDataURL('image/png');
    p.png = new Uint8Array(await (await fetch(p.url)).arrayBuffer());
    var ratio = ch / cw;
    if (!p.w) {                                         // première pose : dans la case, posée sur le trait
      var bw = c.place[2] * 0.92, bh = c.place[3] + 22;
      p.w = ratio > bh / bw ? bh / ratio : bw; p.h = p.w * ratio;
      p.x = c.place[0] + (c.place[2] - p.w) / 2; p.y = c.place[1] + c.place[3] + 3 - p.h;
      p.w *= p.taille / 100; p.h *= p.taille / 100; p.x = c.place[0] + (c.place[2] - p.w) / 2; p.y = c.place[1] + c.place[3] + 3 - p.h;
    } else {                                            // même largeur, même pied, nouvelle proportion
      var bas = p.y + p.h; p.h = p.w * ratio; p.y = bas - p.h;
    }
    apercu(); dessiner();
  }

  // ---------- champs communs (date) ----------
  $('date').oninput = function () { champsCommuns.forEach(function (ch) { communs[ch.id] = $('date').value.trim(); }); dessiner(); };

  // ---------- rouvrir un parchemin déjà signé ----------
  $('ouvrir').onchange = async function () {
    var f = this.files[0]; this.value = '';
    if (!f) return;
    var o = new Uint8Array(await f.arrayBuffer());
    try {
      var pdf = await PDFLib.PDFDocument.load(o, { updateMetadata: false }), pg = pdf.getPage(0).getSize(), m = lireMeta(pdf);
      var meme = pdf.getPageCount() === conf.pages && Math.abs(pg.width - conf.page_pt[0]) <= 1 && Math.abs(pg.height - conf.page_pt[1]) <= 1;
      // un PDF qui se dit de cet acte (ou de son ancien nom, s'il a été renommé) est admis même d'une composition plus
      // ancienne ; un PDF muet doit être de celle en ligne
      if (m.acte ? m.acte !== conf.slug && (conf.anciens || []).indexOf(m.acte) < 0 : !meme) throw new Error();
    } catch (e) { alert("Ce PDF n'est pas ce parchemin."); return; }
    octets = o; poses = {}; communs = {}; $('date').value = ''; courante = null; panneau.hidden = true;
    await afficher();
  };

  // ---------- fabriquer le PDF signé ----------
  telecharger.onclick = async function () {
    telecharger.disabled = true; etat.textContent = 'Fabrication du parchemin signé…';
    try {
      var pdf = await PDFLib.PDFDocument.load(octets, { updateMetadata: false });
      pdf.registerFontkit(fontkit);
      // police entière : découpée (`subset`), fontkit perd la plupart des glyphes de Gentium ; elle ajoute environ
      // 460 Ko au PDF par signataire
      var fonte = await pdf.embedFont(police, { subset: false });
      var encre = PDFLib.rgb(0.17, 0.10, 0.06);
      var ecrire = function (page, t, r) {
        var s = CORPS;
        while (s > 6 && fonte.widthOfTextAtSize(t, s) > r[2] + 4) s -= 0.5;
        page.drawText(t, { x: r[0] + 1, y: HP - (r[1] + r[3]) + 1.5, size: s, font: fonte, color: encre });
      };
      var meta = lireMeta(pdf), nouvelles = [], arrondi = function (v) { return Math.round(v * 100) / 100; };
      meta.signatures = meta.signatures || [];
      for (var i = 0; i < cases.length; i++) {
        var c = cases[i], p = poses[c.id];
        if (!p) continue;
        var page = pdf.getPage(c.page), rect = null, textes = {};
        if (p.png) {
          var im = await pdf.embedPng(p.png);
          page.drawImage(im, { x: p.x, y: HP - p.y - p.h, width: p.w, height: p.h });
          rect = [p.x, p.y, p.w, p.h].map(arrondi);
        }
        c.champs.forEach(function (ch) { var t = (p.champs[ch.id] || '').trim(); if (t) { ecrire(page, t, ch.rect); textes[ch.id] = t; } });
        if (rect || Object.keys(textes).length) { meta.signatures.push({ c: c.id, r: rect, t: textes }); nouvelles.push(c.id); }
      }
      champsCommuns.forEach(function (ch) {
        var t = communs[ch.id];
        if (t && t !== existants[ch.id]) { ecrire(pdf.getPage(ch.page), t, ch.rect); meta.communs = meta.communs || {}; meta.communs[ch.id] = t; }
      });
      pdf.setSubject(JSON.stringify(meta));
      var mots = (pdf.getKeywords() || '').split(/\s+/).filter(Boolean);
      nouvelles.forEach(function (id) { if (mots.indexOf('signe:' + id) < 0) mots.push('signe:' + id); });
      pdf.setKeywords(mots);
      var sortie = await pdf.save();
      var lien = document.createElement('a');
      lien.href = URL.createObjectURL(new Blob([sortie], { type: 'application/pdf' }));
      lien.download = nomFichier; document.body.appendChild(lien); lien.click(); lien.remove();
      octets = sortie; poses = {}; communs = {}; $('date').value = ''; courante = null; panneau.hidden = true;
      await afficher();
      etat.textContent = 'Parchemin signé téléchargé (' + nomFichier + '). Rendez-le à qui vous l\'a confié ; le signataire suivant ' +
        'l\'ouvrira ici avec « Ouvrir un parchemin déjà signé ».';
    } catch (e) {
      console.error(e); etat.textContent = 'La fabrication a échoué : ' + e.message; telecharger.disabled = false;
    }
  };

  await afficher();
})();
