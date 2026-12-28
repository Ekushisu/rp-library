(function () {
  var corps = document.body, roule = document.getElementById('roule'), deroule = document.getElementById('deroule');
  var feuille = document.getElementById('feuille'), compteur = document.getElementById('compteur');
  var pages = feuille.querySelectorAll('img'), calme = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var enMouvement = false, DUREE = calme ? 0 : 1000, DEROULE = calme ? 0 : 1100;

  function axe() { return deroule.querySelector('.r-axe').offsetHeight; }
  function hauteurFeuille() {
    var cs = getComputedStyle(deroule);
    return deroule.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 2 * axe();
  }
  // le rouleau levé vient se placer à l'endroit de l'axe du haut, à la largeur de la feuille
  function poseLevee() {
    var r = roule.getBoundingClientRect(), s = document.getElementById('scene').getBoundingClientRect();
    var k = (deroule.clientWidth * 1.03) / roule.offsetWidth;
    var y = parseFloat(getComputedStyle(deroule).paddingTop) + axe() - (r.top + r.height / 2 - s.top);
    roule.style.setProperty('--leve', 'translate(-50%, -50%) translateY(' + y + 'px) rotate(0deg) scale(' + k + ')');
  }
  function etat() {
    // tant que la première image n'a pas de hauteur (feuille encore roulée, image en cours de chargement), on est à la page 1
    if (pages.length < 2) { compteur.textContent = ''; return; }   // une seule feuille : rien à compter
    var h = pages[0] ? pages[0].offsetHeight : 0;
    var i = h ? Math.max(1, Math.min(pages.length, Math.floor((feuille.scrollTop + feuille.clientHeight * 0.35) / h) + 1)) : 1;
    compteur.textContent = i + ' / ' + pages.length;
    if (!corps.classList.contains('sur-table')) history.replaceState(null, '', i > 1 ? '#' + i : location.pathname);
  }
  feuille.addEventListener('scroll', etat, { passive: true });

  // dérouler : le rouleau se lève, se met droit, puis la feuille descend entre ses deux axes
  function derouler(page) {
    if (enMouvement || !corps.classList.contains('sur-table')) return;
    enMouvement = true;
    poseLevee();
    corps.classList.add('en-main');
    roule.classList.add('leve');
    setTimeout(function () {
      deroule.classList.add('visible'); deroule.setAttribute('aria-hidden', 'false');
      roule.classList.add('cache');
      corps.classList.remove('sur-table'); corps.classList.remove('en-main');
      feuille.style.height = hauteurFeuille() + 'px';
      setTimeout(function () {
        enMouvement = false; feuille.focus({ preventScroll: true });
        if (page > 1 && pages[page - 1]) feuille.scrollTop = pages[page - 1].offsetTop - feuille.offsetTop;
        etat();
      }, DEROULE);
    }, DUREE);
  }
  // réenrouler : la feuille remonte, puis le rouleau retourne sur la table
  function reposer() {
    if (enMouvement || corps.classList.contains('sur-table')) return;
    enMouvement = true;
    feuille.style.height = '0px';
    history.replaceState(null, '', location.pathname);
    setTimeout(function () {
      feuille.scrollTop = 0;
      roule.classList.remove('cache');
      deroule.classList.remove('visible'); deroule.setAttribute('aria-hidden', 'true');
      corps.classList.add('sur-table');
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        roule.classList.remove('leve');
        setTimeout(function () { enMouvement = false; roule.focus({ preventScroll: true }); }, DUREE);
      }); });
    }, DEROULE);
  }
  roule.addEventListener('click', function () { derouler(1); });
  document.getElementById('reposer').onclick = reposer;
  document.addEventListener('keydown', function (e) {
    var surTable = corps.classList.contains('sur-table');
    if (e.key === 'Escape' && !surTable) return reposer();
    if (surTable && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) { e.preventDefault(); derouler(1); }
  });
  window.addEventListener('resize', function () { if (!corps.classList.contains('sur-table')) feuille.style.height = hauteurFeuille() + 'px'; });

  // un lien vers une page déroule directement le parchemin à cette page
  var depart = parseInt(location.hash.slice(1), 10);
  if (depart >= 1 && depart <= pages.length) {
    corps.classList.remove('sur-table'); roule.classList.add('cache');
    deroule.classList.add('visible'); deroule.setAttribute('aria-hidden', 'false');
    feuille.style.transition = 'none'; feuille.style.height = hauteurFeuille() + 'px';
    requestAnimationFrame(function () {
      feuille.scrollTop = pages[depart - 1].offsetTop - feuille.offsetTop; feuille.style.transition = ''; etat();
    });
  }
  etat();
})();
