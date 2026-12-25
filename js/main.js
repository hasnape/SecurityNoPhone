function updateLanguageSelectUI(lang) {
  const select = document.getElementById('langSwitcher');
  if (!select) {
    return;
  }

  if (select.value !== lang) {
    select.value = lang;
  }

  const option = select.querySelector(`option[value="${lang}"]`);
  const flagUrl = option && option.dataset ? option.dataset.flag : null;

  if (flagUrl) {
    select.style.backgroundImage = `url('${flagUrl}')`;
    select.style.backgroundRepeat = 'no-repeat';
    select.style.backgroundSize = '20px 14px';

    const isRTL = lang === 'ar';
    if (isRTL) {
      select.style.backgroundPosition = 'calc(100% - 8px) center';
      select.style.paddingLeft = '0.6rem';
      select.style.paddingRight = '2.2rem';
    } else {
      select.style.backgroundPosition = '8px center';
      select.style.paddingLeft = '2.2rem';
      select.style.paddingRight = '0.6rem';
    }
  } else {
    select.style.backgroundImage = 'none';
    select.style.paddingLeft = '';
    select.style.paddingRight = '';
    select.style.backgroundPosition = '';
  }
}

function setLanguage(lang) {
  const targetLang = ['fr', 'en', 'de', 'ar'].includes(lang) ? lang : 'fr';
  localStorage.setItem('lang', targetLang);
  switchLanguage(targetLang);
}

function setupLanguageSwitcher(initialLang) {
  const select = document.getElementById('langSwitcher');
  if (!select) {
    return;
  }

  const langToApply = initialLang || localStorage.getItem('lang') || 'fr';
  updateLanguageSelectUI(langToApply);

  if (select.dataset.langBound === 'true') {
    return;
  }

  select.addEventListener('change', event => {
    const selectedLang = event.target.value || 'fr';
    setLanguage(selectedLang);
  });
  select.dataset.langBound = 'true';
}

function switchLanguage(lang) {
  const requestedLang = lang || localStorage.getItem('lang') || 'fr';
  const currentLang = ['fr', 'en', 'de', 'ar'].includes(requestedLang) ? requestedLang : 'fr';
  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
  updateLanguageSelectUI(currentLang);
  const translations = window.translations ? window.translations[currentLang] : null;
  if (!translations) {
    console.warn(`No translations found for language: ${currentLang}`);
    return;
  }

  // Apply synchronously so fast language changes cannot overwrite each other.
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (key && translations[key] !== undefined) {
        if (el.tagName === 'META') {
          el.setAttribute('content', translations[key]);
        } else {
          el.innerHTML = translations[key];
        }
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key && translations[key] !== undefined) {
        el.setAttribute('placeholder', translations[key]);
      }
    });

    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      const key = el.getAttribute('data-i18n-title');
      if (key && translations[key] !== undefined) {
        el.setAttribute('title', translations[key]);
      }
    });

    document.querySelectorAll('[data-i18n-alt]').forEach(el => {
      const key = el.getAttribute('data-i18n-alt');
      if (key && translations[key] !== undefined) {
        el.setAttribute('alt', translations[key]);
      }
    });

    // Fade in elements
    document.querySelectorAll('[data-i18n], [data-i18n-placeholder], [data-i18n-title]').forEach(el => {
      el.classList.remove('fade-out');
    });

    const cookieBanner = document.getElementById("cookie-banner");
    if (cookieBanner) {
      const messageEl = cookieBanner.querySelector("[data-i18n='cookie_message']");
      const btnEl = cookieBanner.querySelector("button[data-i18n='cookie_button_ok']");
      const refuseEl = cookieBanner.querySelector("button[data-i18n='cookie_button_refuse']");
      const linkEl = cookieBanner.querySelector("a[data-i18n='cookie_more_info']");
      if (messageEl && translations["cookie_message"] !== undefined) {
        messageEl.textContent = translations["cookie_message"];
      }
      if (btnEl && translations["cookie_button_ok"] !== undefined) {
        btnEl.textContent = translations["cookie_button_ok"];
      }
      if (refuseEl && translations["cookie_button_refuse"] !== undefined) {
        refuseEl.textContent = translations["cookie_button_refuse"];
      }
      if (linkEl && translations["cookie_more_info"] !== undefined) {
        linkEl.textContent = translations["cookie_more_info"];
      }
    }
    document.querySelectorAll('[data-current-year]').forEach(el => {
      el.textContent = new Date().getFullYear();
    });
    document.dispatchEvent(new CustomEvent('language:changed', { detail: { lang: currentLang } }));
}

function setCookieChoice(choice) {
  localStorage.setItem("cookiesAccepted", choice);
  const banner = document.getElementById("cookie-banner");
  if (banner) {
    banner.style.display = "none";
  }
}

function acceptCookies() {
  setCookieChoice("true");
}

function refuseCookies() {
  setCookieChoice("false");
}

function setupCookieBanner() {
  const banner = document.getElementById("cookie-banner");
  if (!banner || banner.dataset.cookieBound === "true") {
    return;
  }
  const acceptBtn = banner.querySelector('[data-cookie-action="accept"]');
  const refuseBtn = banner.querySelector('[data-cookie-action="refuse"]');
  if (acceptBtn) {
    acceptBtn.addEventListener("click", () => setCookieChoice("true"));
  }
  if (refuseBtn) {
    refuseBtn.addEventListener("click", () => setCookieChoice("false"));
  }
  banner.dataset.cookieBound = "true";
}

function handleCookieBanner() {
  const accepted = localStorage.getItem("cookiesAccepted");
  const banner = document.getElementById("cookie-banner");
  if (banner) {
    if (accepted === "true" || accepted === "false") {
      banner.style.display = "none";
    } else {
      banner.style.display = "flex";
    }
  }
}

function setupSmoothScroll() {
  document.querySelectorAll('[data-scroll-target]').forEach(link => {
    if (link.dataset.smoothScrollBound === 'true') {
      return;
    }

    link.addEventListener('click', event => {
      const targetSelector = link.getAttribute('data-scroll-target');
      if (!targetSelector) {
        return;
      }

      const targetElement = document.querySelector(targetSelector);
      if (!targetElement) {
        return;
      }

      event.preventDefault();
      targetElement.scrollIntoView({ behavior: 'smooth', block: 'start' });

      if (typeof history.replaceState === 'function') {
        history.replaceState(null, '', targetSelector);
      } else {
        window.location.hash = targetSelector;
      }
    });

    link.dataset.smoothScrollBound = 'true';
  });
}

function setupActiveNavLink() {
  const pathParts = window.location.pathname.replace(/\/$/, '').split('/');
  const currentPage = pathParts.pop() || 'index.html';
  const navLinks = document.querySelectorAll('.snf-navbar .nav-link[href], .snf-navbar .dropdown-item[href]');
  navLinks.forEach(link => {
    const href = link.getAttribute('href') || '';
    const linkPage = href.replace(/\/$/, '').split('/').pop();
    if (linkPage && linkPage === currentPage) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
      // Also mark parent dropdown toggle as active
      const parentDropdown = link.closest('.dropdown');
      if (parentDropdown) {
        const toggle = parentDropdown.querySelector('.dropdown-toggle');
        if (toggle) {
          toggle.classList.add('active');
        }
      }
    }
  });
}

function setupNavbarToggler() {
  const burgerBtn = document.querySelector('.navbar-toggler');
  const navbarCollapse = document.getElementById('snfNav');
  if (!burgerBtn || !navbarCollapse || burgerBtn.dataset.togglerBound === 'true') {
    return;
  }

  navbarCollapse.addEventListener('show.bs.collapse', () => {
    burgerBtn.classList.add('is-active');
  });
  navbarCollapse.addEventListener('hide.bs.collapse', () => {
    burgerBtn.classList.remove('is-active');
  });
  burgerBtn.dataset.togglerBound = 'true';
}

function setupAnnouncementBanner() {
  const banner = document.getElementById('snf-banner');
  const closeBtn = document.getElementById('snf-banner-close');
  if (!banner) return;
  if (localStorage.getItem('snf-banner-dismissed') === '1') {
    banner.hidden = true;
    return;
  }
  if (closeBtn && !closeBtn.dataset.bannerBound) {
    closeBtn.addEventListener('click', () => {
      banner.hidden = true;
      localStorage.setItem('snf-banner-dismissed', '1');
    });
    closeBtn.dataset.bannerBound = 'true';
  }
}

function loadNavbar() {
  fetch("includes/navbar.html?v=20261225-admin-menu-v1")
    .then(res => {
      if (!res.ok) {
        throw new Error(`Failed to load navbar.html: ${res.status} ${res.statusText}`);
      }
      return res.text();
    })
    .then(html => {
      const navContainer = document.getElementById("navbar-container") || document.getElementById("navbar-placeholder");
      if (!navContainer) {
        console.warn("Navbar container not found.");
        return;
      }
      navContainer.innerHTML = html;
      const lang = localStorage.getItem("lang") || "fr";
      setupLanguageSwitcher(lang);
      setupNavbarToggler();
      setupAnnouncementBanner();
      setupSmoothScroll();
      setupActiveNavLink();
    })
    .catch(error => console.error("Error loading navbar:", error));
}

function loadFooter() {
  fetch("includes/footer.html?v=20261221-devis-v1")
    .then(res => {
      if (!res.ok) {
        throw new Error(`Failed to load footer.html: ${res.status} ${res.statusText}`);
      }
      return res.text();
    })
    .then(html => {
      const footerContainer = document.getElementById("footer-container") || document.getElementById("footer-placeholder");
      if (footerContainer) {
        footerContainer.innerHTML = html;
      } else {
        const bodyEnd = document.body;
        if (bodyEnd) bodyEnd.insertAdjacentHTML('beforeend', html);
        console.warn("Footer container not found, appended to body.");
      }
      setupCookieBanner();
      handleCookieBanner();
      switchLanguage(localStorage.getItem("lang") || "fr");
    })
    .catch(error => console.error("Error loading footer:", error));
}

async function initializePage() {
  const availableLangs = ["fr", "en", "de", "ar"];
  if (!localStorage.getItem("lang")) {
    const browserLang = navigator.language.slice(0, 2).toLowerCase();
    const detectedLang = availableLangs.includes(browserLang) ? browserLang : "fr";
    localStorage.setItem("lang", detectedLang);
  }
  const savedLang = localStorage.getItem("lang");
  const currentLang = availableLangs.includes(savedLang) ? savedLang : 'fr';
  localStorage.setItem('lang', currentLang);
  document.documentElement.lang = currentLang;
  document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';

  const navbarPromise = new Promise((resolve, reject) => {
    fetch("includes/navbar.html?v=20261225-admin-menu-v1")
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load navbar.html: ${res.status}`);
        return res.text();
      })
      .then(html => {
        const navContainer = document.getElementById("navbar-container") || document.getElementById("navbar-placeholder");
        if (navContainer) navContainer.innerHTML = html;
        else console.warn("Navbar container not found.");
        setupLanguageSwitcher(currentLang);
        setupNavbarToggler();
        setupAnnouncementBanner();
        setupActiveNavLink();
        resolve();
      })
      .catch(error => {
        console.error("Error loading navbar:", error);
        reject(error);
      });
  });

  const footerPromise = new Promise((resolve, reject) => {
    fetch("includes/footer.html?v=20261221-devis-v1")
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load footer.html: ${res.status}`);
        return res.text();
      })
      .then(html => {
        const footerContainer = document.getElementById("footer-container") || document.getElementById("footer-placeholder");
        if (footerContainer) footerContainer.innerHTML = html;
        else {
          const bodyEnd = document.body;
          if (bodyEnd) bodyEnd.insertAdjacentHTML('beforeend', html);
          console.warn("Footer container not found, appended to body.");
        }
        setupCookieBanner();
        handleCookieBanner();
        resolve();
      })
      .catch(error => {
        console.error("Error loading footer:", error);
        reject(error);
      });
  });

  try {
    await Promise.all([navbarPromise, footerPromise]);
  } catch (error) {
    console.error("Error initializing page components:", error);
  } finally {
    switchLanguage(currentLang);
    setupSmoothScroll();
  }
}

window.applyTranslations = switchLanguage;

document.addEventListener("DOMContentLoaded", () => {
  initializePage();
});
