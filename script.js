/* ════════════════════════════════════════════════════════════════
   SCROLL LOCK — يمنع الصفحة من التحرك خلف المودالز على الموبايل
   ════════════════════════════════════════════════════════════════
   
   المشكلة: على iOS Safari وأندرويد، لما مودال يتفتح
   المستخدم ممكن يعمل scroll في الصفحة اللي تحت المودال.
   
   الحل: نحفظ مكان الـ scroll → نعمل body fixed → لما نقفل نرجعه.
*/
let _scrollLockCount = 0;
let _scrollY = 0;

function lockScroll() {
  _scrollLockCount++;
  if (_scrollLockCount === 1) {
    _scrollY = window.scrollY;
    document.body.style.top = `-${_scrollY}px`;
    document.body.classList.add('modal-open');
  }
}

function unlockScroll() {
  _scrollLockCount = Math.max(0, _scrollLockCount - 1);
  if (_scrollLockCount === 0) {
    document.body.classList.remove('modal-open');
    document.body.style.top = '';
    window.scrollTo(0, _scrollY);
  }
}

function toggleFabMenu(){
  const btn=document.getElementById('fabMenuBtn'),panel=document.getElementById('fabMenuPanel'),overlay=document.getElementById('fabOverlay');
  const open=panel.classList.toggle('open');btn.classList.toggle('open',open);overlay.classList.toggle('open',open);
}
function closeFabMenu(){
  document.getElementById('fabMenuBtn').classList.remove('open');
  document.getElementById('fabMenuPanel').classList.remove('open');
  document.getElementById('fabOverlay').classList.remove('open');
}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeFabMenu();});


/* ════════════════════════════════════════════════════════════════
   MEAL PLANNER — Centralised Update Architecture
   ════════════════════════════════════════════════════════════════

   DATA FLOW (single direction):
   ──────────────────────────────
   User action  →  mutate State  →  updateAll()
                                      ├─ calculateTotals()   [pure math]
                                      ├─ updateHeader()      [sticky stats bar]
                                      ├─ updateMealCards()   [per-meal sections]
                                      └─ updateNutrition()   [dashboard]

   External API:
     MealPlanner.set(meal, macro, grams)
     MealPlanner.setMeal(meal, { protein, fat, carbs, veg })
     MealPlanner.getState()
     MealPlanner.reset()
   ════════════════════════════════════════════════════════════════ */

"use strict";

/* ──────────────────────────────────────────────
   1. CONSTANTS
   ────────────────────────────────────────────── */
const MACRO_CONFIG = {
  protein: { kcalPerGram: 4,   label: "Protein",   labelAr: "بروتين"      },
  fat:     { kcalPerGram: 9,   label: "Fat",        labelAr: "دهون"        },
  carbs:   { kcalPerGram: 4,   label: "Carbs",      labelAr: "كربوهيدرات" },
  veg:     { kcalPerGram: 0.5, label: "Vegetables", labelAr: "خضروات"      },
};

const MEALS       = ["breakfast", "lunch", "dinner", "snacks"];
const MACROS      = Object.keys(MACRO_CONFIG);
const TARGET_KCAL = 1460;

/* Gram targets derived from calorie goal */
const MACRO_TARGETS = {
  protein: Math.round(TARGET_KCAL * 0.30 / 4),  // 110 g
  fat:     Math.round(TARGET_KCAL * 0.30 / 9),  //  49 g
  carbs:   Math.round(TARGET_KCAL * 0.35 / 4),  // 128 g
  veg:     400,                                   // WHO recommendation
};

/* ──────────────────────────────────────────────
   2. STATE  —  single source of truth
   ────────────────────────────────────────────── */
const State = {
  meals: {
    breakfast: { protein: 0, fat: 0, carbs: 0, veg: 0 },
    lunch:     { protein: 0, fat: 0, carbs: 0, veg: 0 },
    dinner:    { protein: 0, fat: 0, carbs: 0, veg: 0 },
    snacks:    { protein: 0, fat: 0, carbs: 0, veg: 0 },
  },
  totals: { calories: 0, protein: 0, fat: 0, carbs: 0, veg: 0 },
};

/* ──────────────────────────────────────────────
   3. DOM CACHE
   ────────────────────────────────────────────── */
const DOM = {};

function cacheDOM() {
  DOM.statConsumed  = document.querySelector('[data-stat="consumed"]');
  DOM.statRemaining = document.querySelector('[data-stat="remaining"]');
  DOM.statTarget    = document.querySelector('[data-stat="target"]');

  DOM.meals = {};
  MEALS.forEach(meal => {
    DOM.meals[meal] = {
      calBadge: document.querySelector(`[data-meal="${meal}"][data-field="cal-badge"]`),
      totalCal: document.querySelector(`[data-meal="${meal}"][data-field="total-cal"]`),
    };
    MACROS.forEach(macro => {
      const item = document.querySelector(`.meal-item[data-meal="${meal}"][data-macro="${macro}"]`);
      DOM.meals[meal][macro] = {
        valueEl: document.querySelector(`[data-meal="${meal}"][data-macro="${macro}"][data-field="grams"]`),
        trackEl: item?.querySelector(".meal-item__progress-track") ?? null,
        fillEl:  item?.querySelector(".meal-item__progress-fill")  ?? null,
      };
    });
  });

  DOM.dash = {
    ringFill: document.getElementById("ringFill"),
    calPct:   document.getElementById("dashCalPct"),
    rows: {},
  };
  ["cal","protein","fat","carbs","veg"].forEach(k => {
    DOM.dash.rows[k] = {
      fill: document.getElementById(`dashFill${cap(k)}`),
      val:  document.getElementById(`dashVal${cap(k)}`),
      chip: document.getElementById(`dashChip${cap(k)}`),
      of:   document.getElementById(`dashOf${cap(k)}`),
      sum:  document.getElementById(`sum${cap(k)}`),
    };
  });
}

/* ══════════════════════════════════════════════
   ████  CENTRAL UPDATE PIPELINE  ████
   ══════════════════════════════════════════════ */

/**
 * updateAll() — the single entry point after any state mutation.
 * Runs the full pipeline in order:
 *   calculateTotals → updateHeader → updateMealCards → updateNutrition
 */
function updateAll() {
  calculateTotals();
  updateHeader();
  updateMealCards();
  updateNutrition();
}

/* ──────────────────────────────────────────────
   STEP 1 — calculateTotals()
   Pure math: sum grams across all meals → State.totals
   ────────────────────────────────────────────── */
function calculateTotals() {
  MACROS.forEach(m => (State.totals[m] = 0));
  State.totals.calories = 0;

  MEALS.forEach(meal => {
    MACROS.forEach(macro => {
      const g = State.meals[meal][macro] || 0;
      State.totals[macro]   += g;
      State.totals.calories += g * MACRO_CONFIG[macro].kcalPerGram;
    });
  });

  State.totals.calories = Math.round(State.totals.calories);
}

/* ──────────────────────────────────────────────
   STEP 2 — updateHeader()
   Pushes consumed / remaining into sticky stats bar.
   Turns remaining cell red when over target.
   ────────────────────────────────────────────── */
function updateHeader() {
  const consumed  = State.totals.calories;
  const remaining = TARGET_KCAL - consumed;
  const overBy    = -remaining; // positive when over

  if (DOM.statTarget)    DOM.statTarget.textContent    = TARGET_KCAL;
  if (DOM.statConsumed)  DOM.statConsumed.textContent  = consumed;
  if (DOM.statRemaining) DOM.statRemaining.textContent =
    overBy > 0 ? `+${overBy}` : Math.max(0, remaining);

  const cell = DOM.statRemaining?.closest(".stat-cell");
  if (cell) {
    overBy > 0
      ? cell.style.setProperty("--green", "#B84040")
      : cell.style.removeProperty("--green");
  }
}

/* ──────────────────────────────────────────────
   STEP 3 — updateMealCards()
   Refreshes cal badges, footer totals, gram value
   boxes, and per-macro progress bars for every meal.
   ────────────────────────────────────────────── */
function updateMealCards() {
  MEALS.forEach(meal => {
    const kcal = getMealCalories(meal);
    const d    = DOM.meals[meal];

    if (d.calBadge) d.calBadge.textContent = kcal > 0 ? `${kcal} سعرة` : "— سعرة";
    if (d.totalCal) d.totalCal.textContent = kcal > 0 ? kcal : "—";

    MACROS.forEach(macro => {
      const grams = State.meals[meal][macro] || 0;
      const els   = d[macro];

      if (els.valueEl) els.valueEl.textContent = grams > 0 ? grams : "—";

      if (els.trackEl && els.fillEl) {
        const targetKcal = TARGET_KCAL * getMacroRatio(macro);
        const pct = targetKcal > 0
          ? Math.min(100, Math.round((grams * MACRO_CONFIG[macro].kcalPerGram / targetKcal) * 100))
          : 0;
        els.fillEl.style.width    = `${pct}%`;
        els.trackEl.style.opacity = grams > 0 ? "1" : "0";
      }
    });
  });
}

/* ──────────────────────────────────────────────
   STEP 4 — updateNutrition()
   Refreshes the Nutrition Dashboard:
   SVG ring, calorie bar, four macro bars, summary footer.
   ────────────────────────────────────────────── */
function updateNutrition() {
  const t = State.totals;

  /* ── Calorie ring ── */
  const calPct        = Math.min(100, Math.round((t.calories / TARGET_KCAL) * 100));
  const CIRCUMFERENCE = 2 * Math.PI * 22; // r=22 → ≈138.2
  if (DOM.dash.ringFill) {
    DOM.dash.ringFill.style.strokeDashoffset = CIRCUMFERENCE * (1 - calPct / 100);
    DOM.dash.ringFill.style.stroke =
      calPct > 100 ? "#B84040" : calPct === 100 ? "#357252" : "var(--accent)";
  }
  if (DOM.dash.calPct) DOM.dash.calPct.textContent = calPct;

  /* ── Calorie bar ── */
  _updateDashRow("cal", t.calories, TARGET_KCAL, true);

  /* ── Macro bars ── */
  _updateDashRow("protein", t.protein, MACRO_TARGETS.protein);
  _updateDashRow("fat",     t.fat,     MACRO_TARGETS.fat);
  _updateDashRow("carbs",   t.carbs,   MACRO_TARGETS.carbs);
  _updateDashRow("veg",     t.veg,     MACRO_TARGETS.veg);
}

/* Updates a single dashboard bar row */
function _updateDashRow(key, value, target, isKcal = false) {
  const pct        = target > 0 ? Math.min(110, Math.round((value / target) * 100)) : 0;
  const displayPct = Math.min(100, pct);
  const r          = DOM.dash.rows[key];
  if (!r) return;

  if (r.fill)  r.fill.style.width = `${displayPct}%`;
  if (r.val)   r.val.textContent  = value;
  if (r.of)    r.of.textContent   = `/ ${target} ${isKcal ? "kcal" : "g"}`;
  if (r.sum)   r.sum.textContent  = `${value}${isKcal ? "" : "g"}`;
  if (r.chip) {
    const [cls, lbl]    = _chipStatus(pct);
    r.chip.className    = `dash-row__chip ${cls}`;
    r.chip.textContent  = lbl;
  }
}

/* Status chip thresholds */
function _chipStatus(pct) {
  if (pct === 0)  return ["chip--empty", "—"     ];
  if (pct <  40)  return ["chip--low",   "منخفض" ];
  if (pct <= 90)  return ["chip--good",  "جيد"   ];
  if (pct <= 100) return ["chip--high",  "ممتاز" ];
                  return ["chip--over",  "تجاوز" ];
}

/* ──────────────────────────────────────────────
   HELPERS
   ────────────────────────────────────────────── */
function getMealCalories(meal) {
  return Math.round(
    MACROS.reduce((s, m) => s + (State.meals[meal][m] || 0) * MACRO_CONFIG[m].kcalPerGram, 0)
  );
}

function getMacroRatio(macro) {
  return { protein: 0.30, fat: 0.30, carbs: 0.35, veg: 0.05 }[macro] ?? 0.25;
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/* ──────────────────────────────────────────────
   PUBLIC API  —  window.MealPlanner
   ────────────────────────────────────────────── */
window.MealPlanner = {

  /** Set grams for one macro in one meal. */
  set(meal, macro, grams) {
    if (!State.meals[meal])   { console.warn(`Unknown meal: ${meal}`);   return; }
    if (!MACRO_CONFIG[macro]) { console.warn(`Unknown macro: ${macro}`); return; }
    State.meals[meal][macro] = Math.max(0, Number(grams) || 0);
    updateAll();
  },

  /** Set all macros for one meal at once. */
  setMeal(meal, macros = {}) {
    if (!State.meals[meal]) { console.warn(`Unknown meal: ${meal}`); return; }
    MACROS.forEach(m => {
      if (macros[m] !== undefined)
        State.meals[meal][m] = Math.max(0, Number(macros[m]) || 0);
    });
    updateAll();
  },

  /** Deep-cloned snapshot of current state. */
  getState() { return JSON.parse(JSON.stringify(State)); },

  /** Reset everything to zero. */
  reset() {
    MEALS.forEach(meal => MACROS.forEach(m => (State.meals[meal][m] = 0)));
    updateAll();
  },
};

/* ──────────────────────────────────────────────
   INIT
   ────────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  /* ── Date display ── */
  const headerDate = document.getElementById("headerDate");
  if (headerDate) {
    headerDate.textContent = new Date().toLocaleDateString("ar-EG", {
      weekday: "long", day: "numeric", month: "long"
    });
  }

  cacheDOM();

  /* ── Restore from localStorage (before first updateAll) ── */
  const restored = Storage.load();
  if (restored.found) {
    /* Re-render all food logs */
    MEALS.forEach(meal => {
      renderFoodLog(meal);
      syncResetBtn(meal);
    });
    showRestoreBanner(restored.savedAt);
  }

  updateAll();

  /* Render saved custom meals */
  renderCustomMealsSection();

  /* ── Save indicator initial state ── */
  const ind = document.getElementById("saveIndicator");
  const lbl = document.getElementById("saveLabel");
  if (ind && lbl) {
    if (restored.found) {
      ind.className = "save-indicator saved";
      lbl.textContent = "محفوظ";
    } else {
      ind.className = "save-indicator";
      lbl.textContent = "—";
    }
  }

  /* Modal: close on overlay click */
  document.getElementById("foodModal").addEventListener("click", e => {
    if (e.target === document.getElementById("foodModal")) closeFoodModal();
  });

  /* Builder modal: close on overlay click */
  document.getElementById("builderModal").addEventListener("click", e => {
    if (e.target === document.getElementById("builderModal")) closeBuilderModal();
  });

  /* Confirm dialog: close on overlay click */
  document.getElementById("newDayConfirm").addEventListener("click", e => {
    if (e.target === document.getElementById("newDayConfirm")) closeNewDayConfirm();
  });

  /* Saved-meals picker: close on overlay click */
  document.getElementById("savedMealsPicker").addEventListener("click", e => {
    if (e.target === document.getElementById("savedMealsPicker")) closeSavedMealsPicker();
  });

  /* Keyboard: Escape closes all modals */
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeFoodModal();
      closeBuilderModal();
      closeNewDayConfirm();
      closeSavedMealsPicker();
    }
  });
});

/* ──────────────────────────────────────────────
   FOOD DATABASE
   Per 100g: calories, protein(g), fat(g), carbs(g), veg(bool)
   — فارغة، أضف أطعمتك من زر Food DB —
   ────────────────────────────────────────────── */
const foodDB = [];

/* ──────────────────────────────────────────────
   10. FOOD LOG STATE
   Stores added food entries per meal.
   Each entry: { food, grams, id }
   ────────────────────────────────────────────── */
const FoodLog = {
  entries: { breakfast: [], lunch: [], dinner: [], snacks: [] },

  add(meal, food, grams) {
    const entry = { id: Date.now(), food, grams };
    this.entries[meal].push(entry);
    this._syncMealMacros(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
    showToast(`تمت إضافة ${food.nameAr} ✓`);
  },

  remove(meal, entryId) {
    this.entries[meal] = this.entries[meal].filter(e => e.id !== entryId);
    this._syncMealMacros(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
  },

  /* Write macro totals directly into State, then fire the central pipeline */
  _syncMealMacros(meal) {
    const totals = { protein: 0, fat: 0, carbs: 0, veg: 0 };
    this.entries[meal].forEach(({ food, grams }) => {
      const ratio = grams / 100;
      totals.protein += food.protein * ratio;
      totals.fat     += food.fat     * ratio;
      totals.carbs   += food.carbs   * ratio;
      if (food.isVeg) totals.veg += grams;
    });
    State.meals[meal].protein = Math.round(totals.protein);
    State.meals[meal].fat     = Math.round(totals.fat);
    State.meals[meal].carbs   = Math.round(totals.carbs);
    State.meals[meal].veg     = Math.round(totals.veg);
    updateAll();
  },

  /* Quiet version — updates State WITHOUT calling updateAll (used during bulk restore) */
  _syncMealMacrosQuiet(meal) {
    const totals = { protein: 0, fat: 0, carbs: 0, veg: 0 };
    this.entries[meal].forEach(({ food, grams }) => {
      const ratio = grams / 100;
      totals.protein += food.protein * ratio;
      totals.fat     += food.fat     * ratio;
      totals.carbs   += food.carbs   * ratio;
      if (food.isVeg) totals.veg += grams;
    });
    State.meals[meal].protein = Math.round(totals.protein);
    State.meals[meal].fat     = Math.round(totals.fat);
    State.meals[meal].carbs   = Math.round(totals.carbs);
    State.meals[meal].veg     = Math.round(totals.veg);
  },
};

/* ──────────────────────────────────────────────
   11. FOOD LOG RENDER
   ────────────────────────────────────────────── */
function renderFoodLog(meal) {
  const container = document.querySelector(`[data-meal="${meal}"][data-field="food-log"]`);
  if (!container) return;

  const entries = FoodLog.entries[meal];
  if (!entries.length) { container.innerHTML = ""; return; }

  const header = `<div class="food-log-header">
    <span>الأطعمة المضافة (${entries.length})</span>
  </div>`;

  container.innerHTML = header + entries.map(({ id, food, grams }) => {
    const ratio = grams / 100;
    const cal   = Math.round(food.cal     * ratio);
    const pro   = (food.protein * ratio).toFixed(1);
    const fat   = (food.fat     * ratio).toFixed(1);
    const carbs = (food.carbs   * ratio).toFixed(1);
    /* Build a readable quantity label */
    let qtyLabel = `${grams}g`;
    if (food.unitType && food.unitType !== 'gram' && food.unitGrams && food.unitGrams > 0) {
      const units = Math.round((grams / food.unitGrams) * 10) / 10;
      const uLabel = food.unitLabel || (food.unitType === 'tbsp' ? 'معلقة كبيرة' : 'حبة');
      qtyLabel = `${units} ${uLabel} (${grams}g)`;
    }
    return `
      <div class="food-log-item">
        <div class="food-log-item__emoji">${food.emoji}</div>
        <div class="food-log-item__info">
          <div class="food-log-item__name">${food.nameEn} <span style="font-weight:400;color:var(--text-muted)">(${qtyLabel})</span></div>
          <div class="food-log-item__name-ar">${food.nameAr}</div>
          <div class="food-log-item__macros">بروتين ${pro}g · دهون ${fat}g · كارب ${carbs}g</div>
        </div>
        <div class="food-log-item__cal">${cal} kcal</div>
        <button class="food-log-item__remove" onclick="FoodLog.remove('${meal}', ${id})" aria-label="حذف" title="حذف هذا العنصر">✕</button>
      </div>`;
  }).join("");
}

/* ──────────────────────────────────────────────
   12. MODAL LOGIC
   ────────────────────────────────────────────── */
let _modalMeal    = null;
let _selectedFood = null;
let _activeCategory = "all";

const MEAL_LABELS = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };

function openFoodModal(meal) {
  _modalMeal    = meal;
  _selectedFood = null;
  _activeCategory = "all";
  document.getElementById("foodSearchInput").value = "";
  document.getElementById("qtyInput").value = "";
  document.getElementById("foodPreview").classList.remove("visible");
  document.getElementById("modalAddBtn").disabled = true;

  /* Reset qty unit label and presets */
  const qtyUnit = document.querySelector('.qty-unit');
  if (qtyUnit) qtyUnit.textContent = 'جرام';
  const presetsWrap = document.getElementById('qtyPresets');
  if (presetsWrap) presetsWrap.innerHTML = `
    <button class="qty-preset-btn" onclick="setQty(50)">50g</button>
    <button class="qty-preset-btn active" onclick="setQty(100)">100g</button>
    <button class="qty-preset-btn" onclick="setQty(150)">150g</button>
    <button class="qty-preset-btn" onclick="setQty(200)">200g</button>
    <button class="qty-preset-btn" onclick="setQty(300)">300g</button>
  `;

  /* Update meal tag */
  const tag = document.getElementById("modalMealTag");
  tag.textContent = MEAL_LABELS[meal] || meal;
  tag.dataset.meal = meal;

  /* Reset category chips */
  document.querySelectorAll(".cat-chip").forEach(c => c.classList.remove("active"));
  document.querySelector('.cat-chip[data-cat="all"]').classList.add("active");

  /* Reset qty presets */
  updatePresetHighlight();

  renderFoodGrid(foodDB);
  document.getElementById("foodModal").classList.add("open");
  lockScroll();
  document.getElementById("foodSearchInput").focus();
}

function closeFoodModal() {
  document.getElementById("foodModal").classList.remove("open");
  unlockScroll();
  _modalMeal = _selectedFood = null;
}

/* Category filter */
const FOOD_CATEGORIES = {
  protein: f => f.protein >= 10,
  carbs:   f => f.carbs >= 15,
  fat:     f => f.fat >= 8,
  veg:     f => f.isVeg,
  all:     () => true,
};

function filterByCategory(cat, btn) {
  _activeCategory = cat;
  document.querySelectorAll(".cat-chip").forEach(c => c.classList.remove("active"));
  btn.classList.add("active");
  const q = document.getElementById("foodSearchInput").value;
  filterFoods(q);
}

function filterFoods(query) {
  const allUserFoods = getAllFdbFoods();
  const q = query.trim().toLowerCase();
  let filtered = q
    ? allUserFoods.filter(f =>
        (f.nameEn || "").toLowerCase().includes(q) ||
        (f.nameAr || f.name || "").toLowerCase().includes(q)
      )
    : allUserFoods;
  if (_activeCategory && _activeCategory !== "all") {
    filtered = filtered.filter(FOOD_CATEGORIES[_activeCategory] || (() => true));
  }
  renderFoodGrid(filtered);
}

/* Qty presets */
function setQty(val) {
  document.getElementById("qtyInput").value = val;
  updatePreview();
  updatePresetHighlight();
}

function updatePresetHighlight() {
  const v = parseInt(document.getElementById("qtyInput").value);
  document.querySelectorAll(".qty-preset-btn").forEach(btn => {
    const bv = parseInt(btn.textContent);
    btn.classList.toggle("active", bv === v);
  });
}

/* Toast helper */
let _toastTimer = null;
function showToast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

/* Reset a single meal */
function resetMeal(meal) {
  FoodLog.entries[meal] = [];
  FoodLog._syncMealMacros(meal);
  renderFoodLog(meal);
  syncResetBtn(meal);
  showToast(`تم مسح وجبة ${MEAL_LABELS[meal] || meal} ✓`);
}

/* Show/hide the reset button based on whether the meal has entries */
function syncResetBtn(meal) {
  const btn = document.getElementById(`resetBtn-${meal}`);
  if (!btn) return;
  const hasEntries = FoodLog.entries[meal] && FoodLog.entries[meal].length > 0;
  btn.classList.toggle("visible", hasEntries);
}


/* ──────────────────────────────────────────────
   RENDER FOOD GRID
   ────────────────────────────────────────────── */
function renderFoodGrid(list) {
  const grid = document.getElementById("foodGrid");
  if (!list.length) {
    const hasAnyFoods = getAllFdbFoods().length > 0;
    if (!hasAnyFoods) {
      grid.innerHTML = `<div style="grid-column:span 2;text-align:center;padding:24px 16px">
        <div style="font-size:2rem;margin-bottom:8px">🍽</div>
        <div style="font-size:.84rem;font-weight:600;color:var(--text-primary);margin-bottom:4px">قاعدة بياناتك فارغة</div>
        <div style="font-size:.72rem;color:var(--text-muted)">أضف أطعمتك أولاً من زر Food DB</div>
      </div>`;
    } else {
      grid.innerHTML = `<div style="grid-column:span 2;text-align:center;color:var(--text-muted);font-size:.8rem;padding:20px 0">لا توجد نتائج لهذا البحث</div>`;
    }
    return;
  }
  grid.innerHTML = list.map(f => {
    const unitBadge = (f.unitType && f.unitType !== 'gram' && f.unitGrams)
      ? `<div style="font-size:.58rem;color:var(--gold);margin-top:2px">${f.unitLabel || f.unitType} = ${f.unitGrams}g</div>`
      : '';
    return `
    <div class="food-card ${_selectedFood && _selectedFood.id === f.id ? 'selected' : ''}"
         onclick="selectFood('${f.id}')">
      <div class="food-card__top">
        <span class="food-card__emoji">${f.emoji}</span>
        <div>
          <div class="food-card__name">${f.nameAr || f.name}</div>
          <div class="food-card__name-ar">${f.nameEn || ""}</div>
        </div>
      </div>
      <div class="food-card__cal">${f.cal} kcal / 100g</div>
      <div class="food-card__macros">P:${f.protein}g · F:${f.fat}g · C:${f.carbs}g</div>
      ${unitBadge}
    </div>`;
  }).join("");
}

function selectFood(id) {
  _selectedFood = getAllFdbFoods().find(f => f.id === id) || null;
  if (!_selectedFood) return;
  document.getElementById("modalAddBtn").disabled = false;
  /* Re-render grid using the shared filter function to stay in sync */
  filterFoods(document.getElementById("foodSearchInput").value);

  /* Update qty label and presets for unit-based foods */
  const food = _selectedFood;
  const qtyUnit = document.querySelector('.qty-unit');
  const presetsWrap = document.getElementById('qtyPresets');
  if (food.unitType && food.unitType !== 'gram' && food.unitGrams) {
    const uLabel = food.unitLabel || (food.unitType === 'tbsp' ? 'معلقة كبيرة' : 'حبة');
    if (qtyUnit) qtyUnit.textContent = uLabel;
    /* Set default qty to 1 unit */
    document.getElementById("qtyInput").value = 1;
    /* Replace presets with unit-friendly values */
    if (presetsWrap) presetsWrap.innerHTML = `
      <button class="qty-preset-btn active" onclick="setQty(1)">1 ${uLabel}</button>
      <button class="qty-preset-btn" onclick="setQty(2)">2</button>
      <button class="qty-preset-btn" onclick="setQty(3)">3</button>
      <button class="qty-preset-btn" onclick="setQty(5)">5</button>
    `;
  } else {
    if (qtyUnit) qtyUnit.textContent = 'جرام';
    if (presetsWrap) presetsWrap.innerHTML = `
      <button class="qty-preset-btn" onclick="setQty(50)">50g</button>
      <button class="qty-preset-btn active" onclick="setQty(100)">100g</button>
      <button class="qty-preset-btn" onclick="setQty(150)">150g</button>
      <button class="qty-preset-btn" onclick="setQty(200)">200g</button>
      <button class="qty-preset-btn" onclick="setQty(300)">300g</button>
    `;
    if (!document.getElementById("qtyInput").value) {
      document.getElementById("qtyInput").value = 100;
    }
  }
  updatePreview();
}

/** Convert modal qty input to grams based on selected food's unit */
function _modalQtyToGrams() {
  const qty = parseFloat(document.getElementById("qtyInput").value) || 0;
  if (!_selectedFood) return qty;
  if (_selectedFood.unitType && _selectedFood.unitType !== 'gram' && _selectedFood.unitGrams) {
    return qty * _selectedFood.unitGrams;
  }
  return qty;
}

function changeQty(delta) {
  const input = document.getElementById("qtyInput");
  const isUnitBased = _selectedFood && _selectedFood.unitType && _selectedFood.unitType !== 'gram' && _selectedFood.unitGrams;
  const step = isUnitBased ? 1 : 25;
  const newVal = (parseFloat(input.value) || (isUnitBased ? 1 : 100)) + (delta > 0 ? step : -step);
  input.value = newVal < (isUnitBased ? 0.5 : 1) ? (isUnitBased ? 0.5 : 1) : newVal;
  updatePreview();
  updatePresetHighlight();
}

function updatePreview() {
  if (!_selectedFood) return;
  const grams = _modalQtyToGrams();
  if (grams <= 0) return;
  const ratio = grams / 100;
  const cal    = Math.round(_selectedFood.cal     * ratio);
  const pro    = (_selectedFood.protein * ratio).toFixed(1);
  const fat    = (_selectedFood.fat     * ratio).toFixed(1);
  const carbs  = (_selectedFood.carbs   * ratio).toFixed(1);

  /* Show unit hint if unit-based */
  let unitHint = '';
  if (_selectedFood.unitType && _selectedFood.unitType !== 'gram' && _selectedFood.unitGrams) {
    const qty = parseFloat(document.getElementById("qtyInput").value) || 1;
    const uLabel = _selectedFood.unitLabel || (_selectedFood.unitType === 'tbsp' ? 'معلقة كبيرة' : 'حبة');
    unitHint = `<div style="font-size:.65rem;color:var(--text-3);margin-bottom:4px;text-align:center">
      ${qty} ${uLabel} = ${Math.round(grams)}g
    </div>`;
  }

  const maxCal = 900;
  const proNum   = parseFloat(pro);
  const fatNum   = parseFloat(fat);
  const carbsNum = parseFloat(carbs);
  const bars = [
    { label:"سعرات",   val:`${cal} kcal`, pct: Math.min(100,(cal/maxCal)*100),         color:"var(--accent)"         },
    { label:"بروتين",  val:`${pro}g`,     pct: Math.min(100,(proNum/60)*100),           color:"var(--protein-color)"  },
    { label:"دهون",    val:`${fat}g`,     pct: Math.min(100,(fatNum/80)*100),           color:"var(--fat-color)"      },
    { label:"كارب",    val:`${carbs}g`,   pct: Math.min(100,(carbsNum/100)*100),        color:"var(--carbs-color)"    },
  ];

  document.getElementById("previewBars").innerHTML = unitHint + bars.map(b => `
    <div class="food-preview__bar-row">
      <span class="food-preview__bar-label">${b.label}</span>
      <div class="food-preview__bar-track">
        <div class="food-preview__bar-fill" style="width:${b.pct}%;background:${b.color}"></div>
      </div>
      <span class="food-preview__bar-val">${b.val}</span>
    </div>`).join("");

  document.getElementById("foodPreview").classList.add("visible");
}

function confirmAddFood() {
  if (!_modalMeal || !_selectedFood) return;
  const grams = Math.round(_modalQtyToGrams());
  if (!grams || grams <= 0) { showToast("⚠️ أدخل الكمية"); return; }
  FoodLog.add(_modalMeal, _selectedFood, grams);
  closeFoodModal();
}

/* ══════════════════════════════════════════════════════════════
   CUSTOM MEAL BUILDER
   ══════════════════════════════════════════════════════════════

   FOOD REFERENCE DATABASE — per 100g values
   Each entry: { id, emoji, nameAr, nameEn, cal, protein, fat, carbs, isVeg }
   (uses the same foodDB already declared above — no duplication)

   DATA STRUCTURES
   ───────────────
   Custom Meal:
   {
     id:          string,               // timestamp-based unique id
     name:        string,               // user-chosen name
     ingredients: [
       { foodId: string, grams: number }
     ],
     nutrition:   { calories, protein, fat, carbs }  // computed totals
   }

   CALCULATION CORE — calculateMealNutrition(meal)
   ────────────────────────────────────────────────
   proportional: 100g baseline → scale by (grams/100)
   Returns { calories, protein, fat, carbs }
   ══════════════════════════════════════════════════════════════ */

/* ─── 1. Calculation Core ─────────────────────────────────────
   Pure function — no side effects, easily unit-tested.
   meal = { ingredients: [{ foodId, grams }] }
   ──────────────────────────────────────────────────────────── */
function calculateMealNutrition(meal) {
  const foodMap = {};
  getAllFdbFoods().forEach(f => (foodMap[f.id] = f));

  let calories = 0, protein = 0, fat = 0, carbs = 0;

  (meal.ingredients || []).forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (!food || !grams) return;
    const ratio = grams / 100;
    calories += food.cal     * ratio;
    protein  += food.protein * ratio;
    fat      += food.fat     * ratio;
    carbs    += food.carbs   * ratio;
  });

  return {
    calories: Math.round(calories),
    protein:  Math.round(protein  * 10) / 10,
    fat:      Math.round(fat      * 10) / 10,
    carbs:    Math.round(carbs    * 10) / 10,
  };
}

/* ─── 2. Custom Meals Storage ────────────────────────────────
   Persists to localStorage under key "mealplanner_customeals_v1"
   ──────────────────────────────────────────────────────────── */
const CustomMealDB = (() => {
  const KEY = "mealplanner_customeals_v1";

  let _meals = [];  // in-memory array of custom meal objects

  function _persist() {
    try { localStorage.setItem(KEY, JSON.stringify(_meals)); } catch(_) {}
  }

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      _meals = raw ? JSON.parse(raw) : [];
    } catch(_) { _meals = []; }
  }

  _load();   // hydrate on module init

  return {
    getAll()     { return [..._meals]; },

    save(meal) {
      /* If editing existing: replace; otherwise append */
      const idx = _meals.findIndex(m => m.id === meal.id);
      if (idx >= 0) _meals[idx] = meal;
      else          _meals.push(meal);
      _persist();
    },

    remove(id) {
      _meals = _meals.filter(m => m.id !== id);
      _persist();
    },
  };
})();

/* ─── 3. Builder Modal State ─────────────────────────────────── */
let _builderIngredients = [];   // [{ rowId, foodId, grams }] — live during editing
let _builderRowCounter  = 0;    // unique row id per ingredient

/* ─── Builder Tab Switching ──────────────────────────────────── */
let _builderMode = 'ingredients'; // 'ingredients' | 'manual'

function switchBuilderTab(mode) {
  _builderMode = mode;
  document.getElementById('tabIngr').classList.toggle('active', mode === 'ingredients');
  document.getElementById('tabManual').classList.toggle('active', mode === 'manual');
  document.getElementById('panelIngredients').classList.toggle('active', mode === 'ingredients');
  document.getElementById('panelManual').classList.toggle('active', mode === 'manual');
  builderUpdateSaveBtn();
}

/* ─── Manual entry: update save button state ────────────────── */
function manualUpdateSaveBtn() {
  // update cal hint
  const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
  const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
  const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
  const carb = parseFloat(document.getElementById('manualCarb').value) || 0;

  // Auto-calculate calories if all macros filled and cal field is 0
  const calcCal = Math.round(pro * 4 + fat * 9 + carb * 4);
  const hint = document.getElementById('manualCalHint');
  if ((pro || fat || carb) && !cal && calcCal > 0) {
    hint.textContent = `💡 بناءً على الماكروز = ${calcCal} سعرة`;
  } else {
    hint.textContent = 'أدخل القيم من الملصق الغذائي أو التطبيق';
  }

  builderUpdateSaveBtn();
}

/* ─── 4. Open / Close ─────────────────────────────────────────── */
function openBuilderModal() {
  _builderIngredients = [];
  _builderRowCounter = 0;
  _builderMode = 'ingredients';
  document.getElementById("builderMealName").value = "";
  document.getElementById("builderIngredientGrams").value = "100";
  // Reset tabs to default
  switchBuilderTab('ingredients');
  // Reset manual fields
  ['manualCal','manualPro','manualFat','manualCarb'].forEach(id => {
    document.getElementById(id).value = "";
  });
  document.getElementById('manualCalHint').textContent = 'أدخل القيم من الملصق الغذائي أو التطبيق';
  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();

  /* Populate ingredient select from foodDB */
  const sel = document.getElementById("builderIngredientSelect");
  sel.innerHTML = `<option value="">— اختر مكوناً —</option>`;
  getAllFdbFoods().forEach(f => {
    const opt = document.createElement("option");
    opt.value       = f.id;
    const cal = f.calories_per_100g || f.cal || 0;
    opt.textContent = `${f.emoji || "🍽"} ${f.nameAr || f.name} (${cal} kcal/100g)`;
    sel.appendChild(opt);
  });

  document.getElementById("builderModal").classList.add("open");
  lockScroll();
  document.getElementById("builderMealName").focus();
}

function closeBuilderModal() {
  document.getElementById("builderModal").classList.remove("open");
  unlockScroll();
}

/* ─── 5. Add Ingredient to Builder ──────────────────────────── */
function builderAddIngredient() {
  const sel   = document.getElementById("builderIngredientSelect");
  const grams = parseFloat(document.getElementById("builderIngredientGrams").value) || 0;

  if (!sel.value) { showToast("⚠️ اختر مكوناً أولاً"); return; }
  if (grams < 1)  { showToast("⚠️ أدخل كمية صحيحة"); return; }

  /* Always add a new row — allow same food multiple times with different amounts */
  const rowId = ++_builderRowCounter;
  _builderIngredients.push({ rowId, foodId: sel.value, grams });

  /* Keep food selected, only reset grams for quick multi-add */
  document.getElementById("builderIngredientGrams").value = "100";

  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();
}

/* ─── 6. Remove Ingredient ───────────────────────────────────── */
function builderRemoveIngredient(rowId) {
  _builderIngredients = _builderIngredients.filter(i => i.rowId !== rowId);
  _builderRenderIngredients();
  _builderUpdateNutrition();
  builderUpdateSaveBtn();
}

/* ─── 7. Render Builder Ingredient List ─────────────────────── */
function _builderRenderIngredients() {
  const container = document.getElementById("builderIngredientsList");
  const foodMap   = {};
  getAllFdbFoods().forEach(f => (foodMap[f.id] = f));

  if (!_builderIngredients.length) {
    container.innerHTML = `<div class="builder-empty-state" id="builderEmptyState">أضف مكونات للبدء</div>`;
    return;
  }

  // Render full list from array — no DOM node juggling, no lost references
  container.innerHTML = _builderIngredients.map(({ rowId, foodId, grams }) => {
    const food  = foodMap[foodId];
    if (!food) return "";
    const ratio = grams / 100;
    const cal   = Math.round(food.cal * ratio);
    const pro   = (food.protein * ratio).toFixed(1);
    const fat   = (food.fat     * ratio).toFixed(1);
    const carb  = (food.carbs   * ratio).toFixed(1);
    return `
      <div class="builder-ingredient-row">
        <span class="builder-ingredient-row__emoji">${food.emoji}</span>
        <div class="builder-ingredient-row__info">
          <div class="builder-ingredient-row__name">${food.nameAr} <span style="font-weight:400;color:var(--text-muted)">(${grams}g)</span></div>
          <div class="builder-ingredient-row__macros">${cal} kcal · P${pro}g · F${fat}g · C${carb}g</div>
        </div>
        <span class="builder-ingredient-row__grams">${grams}g</span>
        <button class="builder-ingredient-row__remove"
                onclick="builderRemoveIngredient(${rowId})" aria-label="حذف">✕</button>
      </div>`;
  }).join("");
}

/* ─── 8. Update Nutrition Preview ────────────────────────────── */
function _builderUpdateNutrition() {
  const panel = document.getElementById("builderNutritionPanel");
  if (!_builderIngredients.length) {
    panel.classList.remove("visible");
    return;
  }

  const nut = calculateMealNutrition({ ingredients: _builderIngredients });
  document.getElementById("bnCal").textContent   = nut.calories;
  document.getElementById("bnPro").textContent   = nut.protein + "g";
  document.getElementById("bnFat").textContent   = nut.fat     + "g";
  document.getElementById("bnCarbs").textContent = nut.carbs   + "g";
  panel.classList.add("visible");
}

/* ─── 9. Enable/Disable Save button ──────────────────────────── */
function builderUpdateSaveBtn() {
  const hasName = document.getElementById("builderMealName").value.trim().length > 0;
  let hasData = false;
  if (_builderMode === 'ingredients') {
    hasData = _builderIngredients.length > 0;
  } else {
    const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
    const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
    const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
    const carb = parseFloat(document.getElementById('manualCarb').value) || 0;
    hasData = (cal + pro + fat + carb) > 0;
  }
  document.getElementById("builderSaveBtn").disabled = !(hasName && hasData);
}

/* ─── 10. Save Meal → DB → add to FoodLog as composite food ─── */
function builderSaveMeal() {
  const name   = document.getElementById("builderMealName").value.trim();
  const target = document.getElementById("builderTargetMeal").value;
  if (!name) return;

  if (_builderMode === 'manual') {
    /* Manual entry path */
    const cal  = parseFloat(document.getElementById('manualCal').value)  || 0;
    const pro  = parseFloat(document.getElementById('manualPro').value)  || 0;
    const fat  = parseFloat(document.getElementById('manualFat').value)  || 0;
    const carb = parseFloat(document.getElementById('manualCarb').value) || 0;
    // Use calc if cal field is blank
    const calories = cal; // Uses entered value only — no auto-calculation
    if ((cal + pro + fat + carb) === 0) { showToast("⚠️ أدخل قيمة واحدة على الأقل"); return; }

    const nut = { calories, protein: Math.round(pro*10)/10, fat: Math.round(fat*10)/10, carbs: Math.round(carb*10)/10 };

    /* Build a virtual food entry and add directly to FoodLog */
    const _ts = Date.now();
    const virtualFood = {
      id:      `manual_${_ts}`,
      emoji:   "🍽",
      nameEn:  name,
      nameAr:  name,
      cal:     calories,     // per 100g treated as total (grams = 100)
      protein: pro,
      fat:     fat,
      carbs:   carb,
      isVeg:   false,
    };

    /* Save to custom meals library too */
    const customMeal = {
      id:          `custom_${_ts + 1}`,
      name,
      ingredients: [{ foodId: virtualFood.id, grams: 100 }],
      nutrition:   nut,
      _manualFood: virtualFood,   // stash the virtual food for re-use
    };
    CustomMealDB.save(customMeal);
    /* Virtual food is used directly — no DB registration needed */
    FoodLog.add(target, virtualFood, 100);

    renderCustomMealsSection();
    closeBuilderModal();
    showToast(`✓ "${name}" أضيفت إلى ${MEAL_LABELS[target] || target}`);
    return;
  }

  /* Ingredient-picker path (unchanged) */
  if (!_builderIngredients.length) return;

  const nut = calculateMealNutrition({ ingredients: _builderIngredients });

  const customMeal = {
    id:          `custom_${Date.now()}`,
    name,
    ingredients: [..._builderIngredients],
    nutrition:   nut,
  };

  CustomMealDB.save(customMeal);

  const foodMap = {};
  getAllFdbFoods().forEach(f => (foodMap[f.id] = f));

  _builderIngredients.forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (food) FoodLog.add(target, food, grams);
  });

  renderCustomMealsSection();
  if (document.getElementById("savedMealsPicker").classList.contains("open")) {
    _renderSavedMealsPicker();
  }
  closeBuilderModal();
  showToast(`✓ "${name}" تمت إضافتها إلى ${MEAL_LABELS[target] || target}`);
}

/* ─── 11. Add saved custom meal to a meal slot ───────────────── */
function addCustomMealToLog(customId, target) {
  const meals   = CustomMealDB.getAll();
  const meal    = meals.find(m => m.id === customId);
  if (!meal) return;

  /* ── If this is a manual-entry meal, ensure its virtual food is accessible ── */
  if (meal._manualFood && !_fdbUserFoods.find(f => f.id === meal._manualFood.id)) {
    _fdbUserFoods.push(meal._manualFood);
  }

  const foodMap = {};
  getAllFdbFoods().forEach(f => (foodMap[f.id] = f));

  let added = 0;
  meal.ingredients.forEach(({ foodId, grams }) => {
    const food = foodMap[foodId];
    if (food) { FoodLog.add(target, food, grams); added++; }
  });

  if (!added) {
    showToast(`⚠️ تعذّر إضافة "${meal.name}" — قد تكون البيانات تالفة`);
    return;
  }

  showToast(`✓ "${meal.name}" أضيفت إلى ${MEAL_LABELS[target] || target}`);
}

/* ─── 12. Delete saved custom meal ──────────────────────────── */
function deleteCustomMeal(customId) {
  CustomMealDB.remove(customId);
  renderCustomMealsSection();
  /* If picker is open, refresh it live */
  if (document.getElementById("savedMealsPicker").classList.contains("open")) {
    _renderSavedMealsPicker();
  }
  showToast("🗑 تم حذف الوجبة");
}

/* ─── 13. Render Custom Meals Section ────────────────────────── */
function renderCustomMealsSection() {
  const meals   = CustomMealDB.getAll();
  const list    = document.getElementById("customMealsList");
  const empty   = document.getElementById("customMealsEmpty");
  const count   = document.getElementById("customMealsCount");

  if (count) count.textContent = `${meals.length} وجبة`;

  if (!meals.length) {
    list.innerHTML = "";
    list.appendChild(empty);
    empty.style.display = "block";
    return;
  }

  empty.style.display = "none";
  list.innerHTML = meals.map(m => {
    const ingrNames = m.ingredients.map(i => {
      const f = getAllFdbFoods().find(x => x.id === i.foodId);
      return f ? `${(f.nameAr || f.name)} (${i.grams}g)` : i.foodId ? `(${i.grams}g)` : "";
    }).filter(Boolean).join(" · ");

    return `
      <div class="custom-meal-card">
        <div class="custom-meal-card__info">
          <div class="custom-meal-card__name">🍽 ${m.name}</div>
          <div class="custom-meal-card__ingredients">${ingrNames}</div>
          <div class="custom-meal-card__macros">
            P${m.nutrition.protein}g · F${m.nutrition.fat}g · C${m.nutrition.carbs}g
          </div>
        </div>
        <div class="custom-meal-card__cal">${m.nutrition.calories} kcal</div>
        <div class="custom-meal-card__actions">
          <select class="builder-ingredient-select" id="addSelect-${m.id}"
                  style="width:90px;font-size:.7rem;padding:4px 6px">
            <option value="breakfast">إفطار</option>
            <option value="lunch" selected>غداء</option>
            <option value="dinner">عشاء</option>
            <option value="snacks">خفيفة</option>
          </select>
          <button class="custom-meal-card__btn custom-meal-card__btn--add"
                  onclick="addCustomMealToLog('${m.id}', document.getElementById('addSelect-${m.id}').value)">
            + أضف
          </button>
          <button class="custom-meal-card__btn custom-meal-card__btn--del"
                  onclick="deleteCustomMeal('${m.id}')">🗑</button>
        </div>
      </div>`;
  }).join("");
}

/* ══════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════
   13. PERSISTENCE — localStorage layer
   ══════════════════════════════════════════════════════════════

   Storage key  : "mealplanner_v1"
   Saved shape  : {
     date    : "YYYY-MM-DD",           // day this snapshot belongs to
     entries : { breakfast:[], ... },  // FoodLog.entries — food objects by id
     savedAt : ISO timestamp
   }

   Strategy
   ─────────
   • Every mutation (add / remove / resetMeal) calls Storage.save() via hook.
   • On DOMContentLoaded, Storage.load() runs BEFORE updateAll().
   • FoodLog entries reference foodDB objects by id — serialisation
     stores the id and grams only; deserialisation re-resolves them
     from foodDB so the live reference is always fresh.
   • If the saved date differs from today, a stale-data warning is shown
     but data is still loaded (user may work across midnight).
   ══════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════
   ADD FOOD DROPDOWN — Part 2 toggle / close helpers
   ══════════════════════════════════════════════════════════════ */
const MEALS_ALL = ["breakfast", "lunch", "dinner", "snacks"];

/** Close every open add-dropdown across all meal sections. */
function closeAllDropdowns() {
  MEALS_ALL.forEach(m => {
    const wrap = document.getElementById(`addWrap-${m}`);
    if (wrap) wrap.classList.remove("open");
  });
}

/** Toggle the add-dropdown for one meal; close others first. */
function toggleAddDropdown(meal, e) {
  if (e) { e.stopPropagation(); }
  const wrap   = document.getElementById(`addWrap-${meal}`);
  if (!wrap) return;
  const isOpen = wrap.classList.contains("open");
  closeAllDropdowns();
  if (!isOpen) {
    wrap.classList.add("open");
    _dropdownJustOpened = true;
  }
}

/* Close dropdowns when clicking outside any add-btn-wrap */
let _dropdownJustOpened = false;
document.addEventListener("click", function(e) {
  if (_dropdownJustOpened) { _dropdownJustOpened = false; return; }
  if (!e.target.closest(".add-btn-wrap")) closeAllDropdowns();
});

/* Close on Escape (capture phase so it fires before modal handlers) */
document.addEventListener("keydown", function(e) {
  if (e.key === "Escape") closeAllDropdowns();
}, true);

/**
 * Open the Custom Meal Builder pre-selected to a specific meal slot.
 * Called from the per-meal "إنشاء وجبة مركبة" dropdown item.
 */
function openBuilderModalForMeal(meal) {
  openBuilderModal();
  const sel = document.getElementById("builderTargetMeal");
  if (sel) sel.value = meal;
}

/* ══════════════════════════════════════════════════════════════
   PART 3 — REUSE CUSTOM MEALS PICKER
   ══════════════════════════════════════════════════════════════

   Feature: "My Saved Meals" quick-add option inside every meal
   section's dropdown. When the user clicks "إضافة وجبة محفوظة"
   a compact picker sheet slides up, showing all saved custom meals
   with an instant-add button.

   Flow:
     Dropdown "إضافة وجبة محفوظة" →
       openSavedMealsPicker(meal) →
         Renders picker with saved meals →
           User taps "أضف" →
             addCustomMealToLog(id, meal) →
               FoodLog.add() for each ingredient →
                 Macros + dashboard update + Storage.save()
   ══════════════════════════════════════════════════════════════ */

/** Currently targeted meal for the saved-meals picker. */
let _pickerMeal = null;

/**
 * Open the saved-meals picker sheet for a specific meal slot.
 * @param {string} meal  — "breakfast" | "lunch" | "dinner" | "snacks"
 */
function openSavedMealsPicker(meal) {
  _pickerMeal = meal;
  _renderSavedMealsPicker();
  document.getElementById("savedMealsPicker").classList.add("open");
  lockScroll();
  /* Update the picker header to show which meal we're adding to */
  const tag = document.getElementById("pickerMealTag");
  if (tag) {
    tag.textContent = MEAL_LABELS[meal] || meal;
    tag.dataset.meal = meal;
  }
}

/** Close the saved-meals picker without adding anything. */
function closeSavedMealsPicker() {
  document.getElementById("savedMealsPicker").classList.remove("open");
  unlockScroll();
  _pickerMeal = null;
}

/**
 * Render the list of saved custom meals inside the picker.
 * Called every time the picker opens (ensures fresh data).
 */
function _renderSavedMealsPicker() {
  const meals    = CustomMealDB.getAll();
  const list     = document.getElementById("pickerMealList");
  const empty    = document.getElementById("pickerEmptyState");

  if (!meals.length) {
    list.innerHTML  = "";
    empty.style.display = "block";
    return;
  }

  empty.style.display = "none";
  list.innerHTML = meals.map(m => {
    /* Build a compact ingredient summary (max 3 items shown) */
    const ingrSummary = m.ingredients
      .slice(0, 3)
      .map(i => {
        const f = getAllFdbFoods().find(x => x.id === i.foodId);
        return f ? `${f.emoji} ${f.nameAr} ${i.grams}g` : "";
      })
      .filter(Boolean)
      .join(" · ");
    const moreCount = m.ingredients.length > 3 ? ` +${m.ingredients.length - 3}` : "";

    return `
      <div class="picker-meal-card" id="pickerCard-${m.id}">
        <div class="picker-meal-card__body">
          <div class="picker-meal-card__name">🍽 ${m.name}</div>
          <div class="picker-meal-card__ingredients">${ingrSummary}${moreCount}</div>
          <div class="picker-meal-card__macros">
            <span class="picker-mac picker-mac--cal">${m.nutrition.calories} kcal</span>
            <span class="picker-mac picker-mac--pro">P ${m.nutrition.protein}g</span>
            <span class="picker-mac picker-mac--fat">F ${m.nutrition.fat}g</span>
            <span class="picker-mac picker-mac--carb">C ${m.nutrition.carbs}g</span>
          </div>
        </div>
        <button class="picker-add-btn" onclick="pickerAddMeal('${m.id}')" title="أضف للوجبة">
          <svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          أضف
        </button>
      </div>`;
  }).join("");
}

/**
 * Add a saved custom meal to the currently targeted meal slot.
 * Animates the card briefly to confirm, then closes the picker.
 * @param {string} customId — the custom meal's id
 */
function pickerAddMeal(customId) {
  if (!_pickerMeal) return;

  /* Visual feedback — flash the card green */
  const card = document.getElementById(`pickerCard-${customId}`);
  if (card) {
    card.classList.add("picker-meal-card--added");
    setTimeout(() => card.classList.remove("picker-meal-card--added"), 600);
  }

  addCustomMealToLog(customId, _pickerMeal);

  /* Small delay so the user sees the flash before close */
  setTimeout(closeSavedMealsPicker, 350);
}

/* ══════════════════════════════════════════════════════════════
   13. PERSISTENCE — localStorage layer
   ══════════════════════════════════════════════════════════════

   Storage key  : "mealplanner_v1"
   Saved shape  : {
     date    : "YYYY-MM-DD",           // day this snapshot belongs to
     entries : { breakfast:[], ... },  // FoodLog.entries — food objects by id
     savedAt : ISO timestamp
   }

   Strategy
   ─────────
   • Every mutation (add / remove / resetMeal) calls Storage.save() via hook.
   • On DOMContentLoaded, Storage.load() runs BEFORE updateAll().
   • FoodLog entries reference foodDB objects by id — serialisation
     stores the id and grams only; deserialisation re-resolves them
     from foodDB so the live reference is always fresh.
   • If the saved date differs from today, a stale-data warning is shown
     but data is still loaded (user may work across midnight).
   ══════════════════════════════════════════════════════════════ */

const Storage = (() => {
  const KEY = "mealplanner_v1";

  /* ── helpers ── */
  function todayStr() {
    return new Date().toLocaleDateString("ar-EG", {
      weekday: "long", year: "numeric", month: "long", day: "numeric"
    });
  }
  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }

  /* ── save indicator UI ── */
  let _saveTimer = null;
  function setSaveState(state, label) {
    const ind = document.getElementById("saveIndicator");
    const lbl = document.getElementById("saveLabel");
    if (!ind || !lbl) return;
    ind.className = `save-indicator ${state}`;
    lbl.textContent = label;
  }

  /* ── serialise FoodLog.entries → storable array ── */
  function serialiseEntries() {
    const out = {};
    MEALS.forEach(meal => {
      out[meal] = FoodLog.entries[meal].map(({ id, food, grams }) => ({
        eid: id,          // entry timestamp id
        fid: food.id,     // food database id
        grams,
      }));
    });
    return out;
  }

  /* ── deserialise back to FoodLog.entries ── */
  function deserialiseEntries(raw) {
    const foodMap = {};
    getAllFdbFoods().forEach(f => (foodMap[f.id] = f));

    MEALS.forEach(meal => {
      const rows = raw[meal] || [];
      FoodLog.entries[meal] = rows
        .map(({ eid, fid, grams }) => {
          const food = foodMap[fid];
          if (!food) return null;                   // guard: food removed from DB
          return { id: eid, food, grams };
        })
        .filter(Boolean);
    });
  }

  /* ── public API ── */
  return {

    save() {
      setSaveState("saving", "جاري الحفظ…");
      clearTimeout(_saveTimer);
      _saveTimer = setTimeout(() => {
        try {
          const payload = {
            date:    todayISO(),
            entries: serialiseEntries(),
            savedAt: new Date().toISOString(),
          };
          localStorage.setItem(KEY, JSON.stringify(payload));
          setSaveState("saved", "تم الحفظ");
          /* Fade label after 3 s */
          setTimeout(() => setSaveState("saved", "محفوظ"), 3000);
        } catch (e) {
          /* Quota exceeded or private browsing — fail silently */
          setSaveState("", "—");
          console.warn("MealPlanner: localStorage save failed", e);
        }
      }, 400); /* debounce — batch rapid changes */
    },

    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return { found: false };
        const payload = JSON.parse(raw);
        if (!payload || !payload.entries) return { found: false };
        deserialiseEntries(payload.entries);
        /* Re-sync macros for every meal (don't call updateAll yet — caller does it) */
        MEALS.forEach(meal => FoodLog._syncMealMacrosQuiet(meal));
        return { found: true, date: payload.date, savedAt: payload.savedAt };
      } catch (e) {
        console.warn("MealPlanner: localStorage load failed", e);
        return { found: false };
      }
    },

    clear() {
      localStorage.removeItem(KEY);
      setSaveState("", "—");
    },

    todayStr,
    todayISO,
  };
})();

/* ──────────────────────────────────────────────
   Hook Storage.save() into every mutation
   ────────────────────────────────────────────── */
const _origAdd    = FoodLog.add.bind(FoodLog);
const _origRemove = FoodLog.remove.bind(FoodLog);

FoodLog.add = function(meal, food, grams) {
  _origAdd(meal, food, grams);
  Storage.save();
};
FoodLog.remove = function(meal, entryId) {
  _origRemove(meal, entryId);
  Storage.save();
};

/* Also hook resetMeal so it saves after clearing */
const _origResetMeal = window.resetMeal;
window.resetMeal = function(meal) {
  _origResetMeal(meal);
  Storage.save();
};

/* ──────────────────────────────────────────────
   New Day — confirm dialog
   ────────────────────────────────────────────── */
function openNewDayConfirm() {
  document.getElementById("confirmNewDate").textContent = Storage.todayStr();
  document.getElementById("newDayConfirm").classList.add("open");
  lockScroll();
}

function closeNewDayConfirm() {
  document.getElementById("newDayConfirm").classList.remove("open");
  unlockScroll();
}

function executeNewDay() {
  /* ── 1. Save today to history BEFORE clearing ── */
  HistoryDB.saveDay();

  /* ── 2. Clear all FoodLog entries ── */
  MEALS.forEach(meal => {
    FoodLog.entries[meal] = [];
    FoodLog._syncMealMacrosQuiet(meal);
    renderFoodLog(meal);
    syncResetBtn(meal);
  });
  /* Clear State */
  MEALS.forEach(meal => MACROS.forEach(m => (State.meals[meal][m] = 0)));
  /* Clear storage & update UI */
  Storage.clear();
  WaterState.reset();
  waterRenderBottles();
  updateAll();
  closeNewDayConfirm();
  _historyUpdateFab();
  showToast("تم حفظ يوم أمس وبدء يوم جديد 🌅");
}

/* ══════════════════════════════════════════════════════════════
   HISTORY DATABASE
   ══════════════════════════════════════════════════════════════
   Saves daily snapshots to localStorage under "mealplanner_history_v1"
   Structure: array of day objects sorted newest-first:
   {
     date:    "YYYY-MM-DD",
     dateStr: "الثلاثاء، 7 مايو 2026",
     savedAt: ISO timestamp,
     totals:  { calories, protein, fat, carbs, veg },
     water:   { ml, bottles },
     meals: {
       breakfast: { cal, items: [{nameAr, nameEn, grams, cal}] },
       lunch: ..., dinner: ..., snacks: ...
     }
   }
   ══════════════════════════════════════════════════════════════ */

const HistoryDB = (() => {
  const KEY      = "mealplanner_history_v1";
  const MAX_DAYS = 60; // keep up to 60 days

  let _days = [];

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      _days = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(_days)) _days = [];
    } catch(e) { _days = []; }
  }

  function _persist() {
    try { localStorage.setItem(KEY, JSON.stringify(_days)); } catch(e) {}
  }

  _load(); // hydrate immediately

  return {

    getAll() { return [..._days]; },

    saveDay() {
      /* Build snapshot from current State + FoodLog */
      const t = State.totals;

      /* Skip if nothing was logged today */
      const hasData = MEALS.some(m => FoodLog.entries[m].length > 0);
      if (!hasData) return;

      const dateISO = Storage.todayISO();

      /* Replace if same date already saved (e.g. user pressed "new day" twice) */
      _days = _days.filter(d => d.date !== dateISO);

      const mealSnapshots = {};
      const MEAL_LABELS_AR = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };
      MEALS.forEach(meal => {
        const entries = FoodLog.entries[meal];
        const mealCal = Math.round(
          entries.reduce((s, { food, grams }) =>
            s + (food.cal || 0) * grams / 100, 0)
        );
        mealSnapshots[meal] = {
          cal:   mealCal,
          label: MEAL_LABELS_AR[meal],
          items: entries.map(({ food, grams }) => ({
            nameAr: food.nameAr || food.name,
            nameEn: food.nameEn || "",
            grams,
            cal:    Math.round((food.cal || 0) * grams / 100),
          })),
        };
      });

      const dayObj = {
        date:    dateISO,
        dateStr: new Date().toLocaleDateString("ar-EG", {
          weekday: "long", year: "numeric", month: "long", day: "numeric"
        }),
        savedAt: new Date().toISOString(),
        totals:  {
          calories: t.calories,
          protein:  Math.round(t.protein * 10) / 10,
          fat:      Math.round(t.fat     * 10) / 10,
          carbs:    Math.round(t.carbs   * 10) / 10,
          veg:      Math.round(t.veg     * 10) / 10,
        },
        water: {
          ml:      WaterState.totalML(),
          bottles: WaterState.get(),
        },
        meals: mealSnapshots,
      };

      /* Prepend (newest first) and trim to MAX_DAYS */
      _days.unshift(dayObj);
      if (_days.length > MAX_DAYS) _days = _days.slice(0, MAX_DAYS);
      _persist();
    },

    remove(dateISO) {
      _days = _days.filter(d => d.date !== dateISO);
      _persist();
    },

    count() { return _days.length; },
  };
})();

/* ──────────────────────────────────────────────
   HISTORY MODAL UI
   ────────────────────────────────────────────── */

function openHistoryModal() {
  _renderHistoryModal();
  document.getElementById("historyModal").classList.add("open");
  lockScroll();
}

function closeHistoryModal() {
  document.getElementById("historyModal").classList.remove("open");
  unlockScroll();
}

function _historyUpdateFab() {
  const count = HistoryDB.count();
  const badge = document.getElementById("historyFabBadge");
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count;
    badge.style.display = "inline-flex";
  } else {
    badge.style.display = "none";
  }
}

function _daysAgo(dateISO) {
  const today = new Date(); today.setHours(0,0,0,0);
  const d     = new Date(dateISO); d.setHours(0,0,0,0);
  const diff  = Math.round((today - d) / 86400000);
  if (diff === 1) return "أمس";
  if (diff === 0) return "اليوم";
  return `منذ ${diff} أيام`;
}

function _renderHistoryModal() {
  const days   = HistoryDB.getAll();
  const body   = document.getElementById("historyBody");
  const count  = document.getElementById("historyCount");
  if (count) count.textContent = `${days.length} يوم`;

  if (!days.length) {
    body.innerHTML = `
      <div class="history-empty">
        <div class="history-empty__icon">📋</div>
        <div>لا يوجد سجل أيام سابقة بعد</div>
        <div style="font-size:.72rem;margin-top:6px;color:var(--text-muted)">عند بدء يوم جديد سيُحفظ اليوم الحالي هنا تلقائياً</div>
      </div>`;
    return;
  }

  const MEAL_EMOJI = { breakfast:"🌅", lunch:"☀️", dinner:"🌙", snacks:"🍎" };

  body.innerHTML = days.map((day, idx) => {
    const pct = Math.min(100, Math.round((day.totals.calories / TARGET_KCAL) * 100));
    const over = day.totals.calories > TARGET_KCAL;

    /* Macro bars */
    const macroBars = [
      { label:"بروتين", val: day.totals.protein, target: MACRO_TARGETS.protein, color: "var(--protein)" },
      { label:"دهون",   val: day.totals.fat,     target: MACRO_TARGETS.fat,     color: "var(--fat)" },
      { label:"كارب",   val: day.totals.carbs,   target: MACRO_TARGETS.carbs,   color: "var(--carbs)" },
    ].map(m => {
      const p = Math.min(100, Math.round((m.val / m.target) * 100));
      return `<div class="history-mbar">
        <span class="history-mbar__label">${m.label}</span>
        <div class="history-mbar__track"><div class="history-mbar__fill" style="width:${p}%;background:${m.color}"></div></div>
        <span class="history-mbar__val">${m.val}g</span>
      </div>`;
    }).join("");

    /* Meal cells */
    const mealCells = MEALS.map(meal => {
      const ms = day.meals[meal];
      if (!ms || !ms.items.length) return "";
      const preview = ms.items.slice(0,3).map(i => i.nameAr).join(" · ");
      const more    = ms.items.length > 3 ? ` +${ms.items.length - 3}` : "";
      return `<div class="history-meal-cell">
        <span class="history-meal-cell__emoji">${MEAL_EMOJI[meal]}</span>
        <div class="history-meal-cell__info">
          <div class="history-meal-cell__name">${ms.label}</div>
          <div class="history-meal-cell__items">${preview}${more}</div>
        </div>
        <span class="history-meal-cell__cal">${ms.cal}</span>
      </div>`;
    }).filter(Boolean).join("");

    const waterRow = day.water && day.water.ml > 0
      ? `<div class="history-water-row">
          <span>💧 الماء:</span>
          <span class="history-water-row__val">${day.water.ml} مل</span>
          <span>(${day.water.bottles} ${day.water.bottles === 1 ? "زجاجة" : "زجاجات"})</span>
         </div>`
      : "";

    return `
      <div class="history-day" id="hday-${idx}">
        <div class="history-day__header" onclick="_toggleHistoryDay(${idx})">
          <div class="history-day__date-group">
            <span class="history-day__dot" style="${over ? 'background:#D07070;box-shadow:0 0 6px rgba(208,112,112,.4)' : ''}"></span>
            <div>
              <div class="history-day__date">${day.dateStr}</div>
            </div>
            <span class="history-day__ago">${_daysAgo(day.date)}</span>
          </div>
          <div class="history-day__summary">
            <div class="history-day__macros">
              <span class="history-macro-pill history-macro-pill--pro">${day.totals.protein}g</span>
              <span class="history-macro-pill history-macro-pill--carb">${day.totals.carbs}g</span>
              <span class="history-macro-pill history-macro-pill--wat">${day.water?.ml || 0}ml</span>
            </div>
            <span class="history-day__cal">${day.totals.calories}</span>
            <svg class="history-day__chevron" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </div>

        <div class="history-day__body">

          <!-- Cal bar -->
          <div class="history-cal-bar-wrap">
            <div class="history-cal-bar-label">
              <span>السعرات الحرارية</span>
              <span>${day.totals.calories} / ${TARGET_KCAL} kcal (${pct}%)</span>
            </div>
            <div class="history-cal-bar-track">
              <div class="history-cal-bar-fill ${over ? 'over' : ''}" style="width:${pct}%"></div>
            </div>
          </div>

          <!-- Macro bars -->
          <div class="history-macro-bars">${macroBars}</div>

          <!-- Meal cells -->
          ${mealCells ? `<div class="history-meals-grid">${mealCells}</div>` : ""}

          <!-- Water -->
          ${waterRow}

          <!-- Delete -->
          <div style="display:flex;justify-content:flex-end">
            <button class="history-day__del" onclick="_deleteHistoryDay('${day.date}')">🗑 حذف هذا اليوم</button>
          </div>

        </div>
      </div>`;
  }).join("");
}

function _toggleHistoryDay(idx) {
  const el = document.getElementById(`hday-${idx}`);
  if (el) el.classList.toggle("expanded");
}

function _deleteHistoryDay(dateISO) {
  if (!confirm("هل تريد حذف سجل هذا اليوم نهائياً؟")) return;
  HistoryDB.remove(dateISO);
  _renderHistoryModal();
  _historyUpdateFab();
  showToast("🗑 تم حذف سجل اليوم");
}

/* Init history fab badge on load */
document.addEventListener("DOMContentLoaded", () => {
  _historyUpdateFab();

  /* Close history modal on overlay click */
  const histModal = document.getElementById("historyModal");
  if (histModal) {
    histModal.addEventListener("click", e => {
      if (e.target === histModal) closeHistoryModal();
    });
  }
});

/* ──────────────────────────────────────────────
   Restore banner
   ────────────────────────────────────────────── */
function showRestoreBanner(savedAt) {
  const slot = document.getElementById("restoreBannerSlot");
  if (!slot) return;
  let timeLabel = "";
  try {
    const d = new Date(savedAt);
    timeLabel = d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  } catch(_) {}
  slot.innerHTML = `
    <div class="restore-banner" onclick="dismissRestoreBanner()" title="اضغط للإخفاء">
      <span class="restore-banner__icon">✅</span>
      <span class="restore-banner__text">تم استعادة بياناتك المحفوظة${timeLabel ? ` (${timeLabel})` : ""}</span>
      <button class="restore-banner__close" onclick="dismissRestoreBanner()" aria-label="إغلاق">✕</button>
    </div>`;
  /* Auto-dismiss after 5 s */
  setTimeout(dismissRestoreBanner, 5000);
}

function dismissRestoreBanner() {
  const slot = document.getElementById("restoreBannerSlot");
  if (slot) slot.innerHTML = "";
}

/* ══════════════════════════════════════════════════════════════
   FOOD REFERENCE DATABASE SYSTEM
   ══════════════════════════════════════════════════════════════

   FUNCTIONS:
     calculateFoodByGrams(food, grams)  → { calories, protein, fat, carbs }
     calculateMealTotals(mealItems)     → { calories, protein, fat, carbs }
     saveFoodDatabase()                 → saves to localStorage "foodDatabase"
     loadFoodDatabase()                 → loads from localStorage "foodDatabase"
     addFoodToDatabase()                → reads form + validates + saves
     addItemToMeal(foodId, grams)       → adds calculated item to _fdbMealItems[]

   DATA STRUCTURE — food entry (user-defined):
     { id, name, nameEn, nameAr, emoji,
       cal, calories_per_100g,
       protein, protein_per_100g,
       fat, fat_per_100g,
       carbs, carbs_per_100g,
       isVeg, isUserDefined }

   DATA STRUCTURE — meal item:
     { foodId, grams, calculated: { calories, protein, fat, carbs } }
   ══════════════════════════════════════════════════════════════ */

/* ─── 1. CORE CALCULATION FUNCTIONS ──────────────────────────── */

/**
 * calculateFoodByGrams(food, grams)
 * Pure function — scales per-100g values to actual grams consumed.
 * formula: value = (grams / 100) * value_per_100g
 */
function calculateFoodByGrams(food, grams) {
  if (!food || !grams || grams <= 0) {
    return { calories: 0, protein: 0, fat: 0, carbs: 0 };
  }
  const ratio = grams / 100;
  return {
    calories: Math.round((food.calories_per_100g || food.cal     || 0) * ratio * 10) / 10,
    protein:  Math.round((food.protein_per_100g  || food.protein || 0) * ratio * 10) / 10,
    fat:      Math.round((food.fat_per_100g      || food.fat     || 0) * ratio * 10) / 10,
    carbs:    Math.round((food.carbs_per_100g    || food.carbs   || 0) * ratio * 10) / 10,
  };
}

/**
 * calculateMealTotals(mealItems)
 * Sums calculated nutrition across all meal items.
 */
function calculateMealTotals(mealItems) {
  if (!Array.isArray(mealItems) || !mealItems.length) {
    return { calories: 0, protein: 0, fat: 0, carbs: 0 };
  }
  return mealItems.reduce((totals, item) => {
    const c = item.calculated || {};
    return {
      calories: Math.round((totals.calories + (c.calories || 0)) * 10) / 10,
      protein:  Math.round((totals.protein  + (c.protein  || 0)) * 10) / 10,
      fat:      Math.round((totals.fat      + (c.fat      || 0)) * 10) / 10,
      carbs:    Math.round((totals.carbs    + (c.carbs    || 0)) * 10) / 10,
    };
  }, { calories: 0, protein: 0, fat: 0, carbs: 0 });
}

/* ─── 2. PERSISTENCE ─────────────────────────────────────────── */

const FDB_STORAGE_KEY = "foodDatabase";

/**
 * saveFoodDatabase()
 * Saves user-defined foods to localStorage under "foodDatabase".
 */
function saveFoodDatabase() {
  try {
    localStorage.setItem(FDB_STORAGE_KEY, JSON.stringify(_fdbUserFoods));
    return true;
  } catch (e) {
    console.warn("FoodDatabase: save failed", e);
    return false;
  }
}

/**
 * loadFoodDatabase()
 * Restores user-defined foods from localStorage.
 */
function loadFoodDatabase() {
  try {
    const raw = localStorage.getItem(FDB_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.warn("FoodDatabase: load failed", e);
    return [];
  }
}

/* In-memory user foods — hydrated immediately */
let _fdbUserFoods = loadFoodDatabase();

/** Look up food by id in both built-in DB and user-defined foods */
function getFdbFoodById(id) {
  return _fdbUserFoods.find(f => f.id === id) || null;
}

/** User-defined foods only — no built-in defaults */
function getAllFdbFoods() {
  return [..._fdbUserFoods];
}

/* ─── 3. addFoodToDatabase() ──────────────────────────────────── */

/**
 * addFoodToDatabase()
 * Reads FDB form → validates → creates/updates entry → saves to localStorage.
 */
function addFoodToDatabase() {
  const nameAr = document.getElementById("fdbName").value.trim();
  const nameEn = document.getElementById("fdbNameEn").value.trim() || nameAr;
  const emoji  = document.getElementById("fdbEmoji").value.trim()  || "🍽";
  const isVeg  = document.getElementById("fdbIsVeg").checked;
  const editId = document.getElementById("fdbEditId").value;

  /* Unit fields */
  const unitVal   = document.querySelector('input[name="fdbUnit"]:checked')?.value || 'gram';
  const unitGrams = parseFloat(document.getElementById("fdbUnitGrams").value) || 0;

  /* Raw entered values (per unit or per 100g depending on mode) */
  const calEntered  = parseFloat(document.getElementById("fdbCal").value)  || 0;
  const proEntered  = parseFloat(document.getElementById("fdbPro").value)  || 0;
  const fatEntered  = parseFloat(document.getElementById("fdbFat").value)  || 0;
  const carbEntered = parseFloat(document.getElementById("fdbCarb").value) || 0;

  if (!nameAr) { showToast("⚠️ أدخل اسم الطعام"); return; }
  if (calEntered <= 0) {
    showToast("⚠️ يجب إدخال قيمة السعرات الحرارية"); return;
  }
  if ((unitVal === 'tbsp' || unitVal === 'piece') && unitGrams <= 0) {
    const unitLabel = unitVal === 'tbsp' ? 'المعلقة الكبيرة' : 'الحبة';
    showToast(`⚠️ أدخل عدد الجرامات التي تمثلها ${unitLabel}`); return;
  }

  /* Convert to per-100g values if unit-based */
  let finalCal, finalPro, finalFat, finalCarb;
  const gramRef = document.querySelector('input[name="fdbGramRef"]:checked')?.value || 'per100';
  const customGramAmt = parseFloat(document.getElementById("fdbCustomGramAmount")?.value) || 0;

  if ((unitVal === 'tbsp' || unitVal === 'piece') && unitGrams > 0) {
    const per100 = 100 / unitGrams;
    finalCal  = Math.round(calEntered  * per100 * 10) / 10;
    finalPro  = Math.round(proEntered  * per100 * 10) / 10;
    finalFat  = Math.round(fatEntered  * per100 * 10) / 10;
    finalCarb = Math.round(carbEntered * per100 * 10) / 10;
  } else if (unitVal === 'gram' && gramRef === 'custom' && customGramAmt > 0) {
    /* User entered values for a specific gram amount → convert to per-100g */
    const per100 = 100 / customGramAmt;
    finalCal  = Math.round(calEntered  * per100 * 10) / 10;
    finalPro  = Math.round(proEntered  * per100 * 10) / 10;
    finalFat  = Math.round(fatEntered  * per100 * 10) / 10;
    finalCarb = Math.round(carbEntered * per100 * 10) / 10;
  } else {
    finalCal  = calEntered;
    finalPro  = Math.round(proEntered  * 10) / 10;
    finalFat  = Math.round(fatEntered  * 10) / 10;
    finalCarb = Math.round(carbEntered * 10) / 10;
  }

  const UNIT_LABELS = { gram: 'جرام', tbsp: 'معلقة كبيرة', piece: 'حبة' };

  const foodEntry = {
    id:                editId || `user_${Date.now()}`,
    name:              nameAr,
    nameEn,
    nameAr,
    emoji,
    /* Keep both naming conventions for full compat */
    cal:               finalCal,
    calories_per_100g: finalCal,
    protein:           finalPro,
    protein_per_100g:  finalPro,
    fat:               finalFat,
    fat_per_100g:      finalFat,
    carbs:             finalCarb,
    carbs_per_100g:    finalCarb,
    isVeg,
    isUserDefined: true,
    /* Unit metadata — persisted so editing restores original values */
    unitType:          unitVal,
    unitGrams:         (unitVal !== 'gram') ? unitGrams : null,
    unitLabel:         UNIT_LABELS[unitVal] || 'جرام',
  };

  if (editId) {
    /* Edit existing */
    const uIdx = _fdbUserFoods.findIndex(f => f.id === editId);
    if (uIdx >= 0) _fdbUserFoods[uIdx] = foodEntry;
    showToast(`✓ تم تعديل "${nameAr}"`);
  } else {
    /* New food — add to user-defined list */
    _fdbUserFoods.push(foodEntry);
    showToast(`✓ تمت إضافة "${nameAr}" إلى قاعدة بياناتك`);
  }

  saveFoodDatabase();
  fdbClearForm();
  fdbRefreshList();
  fdbRefreshBuilderSelect();
  _fdbRefreshFoodModal();
}

/* ─── 4. DELETE / EDIT ────────────────────────────────────────── */

function deleteFoodFromDatabase(id) {
  const food = _fdbUserFoods.find(f => f.id === id);
  if (!food) return;
  _fdbUserFoods = _fdbUserFoods.filter(f => f.id !== id);
  saveFoodDatabase();
  fdbRefreshList();
  fdbRefreshBuilderSelect();
  _fdbRefreshFoodModal();
  showToast(`🗑 تم حذف "${food.nameAr || food.name}"`);
}

function editFoodInDatabase(id) {
  const food = getFdbFoodById(id);
  if (!food || !food.isUserDefined) return;

  document.getElementById("fdbName").value   = food.nameAr || food.name || "";
  document.getElementById("fdbNameEn").value = food.nameEn || "";
  document.getElementById("fdbEmoji").value  = food.emoji  || "🍽";
  document.getElementById("fdbIsVeg").checked = !!food.isVeg;
  document.getElementById("fdbEditId").value  = id;
  document.getElementById("fdbSaveBtnLabel").textContent = "حفظ التعديلات";
  document.getElementById("fdbCancelEdit").style.display = "";

  /* Restore unit type */
  const unitType  = food.unitType  || 'gram';
  const unitGrams = food.unitGrams || null;
  const radio = document.querySelector(`input[name="fdbUnit"][value="${unitType}"]`);
  if (radio) { radio.checked = true; }
  /* Sync visual buttons */
  document.querySelectorAll('.fdb-unit-btn').forEach(b => b.classList.remove('active'));
  const activeBtn = document.querySelector(`#fdbUnitOpt-${unitType} .fdb-unit-btn`);
  if (activeBtn) activeBtn.classList.add('active');

  const wrap = document.getElementById("fdbUnitGramsWrap");
  const gramRefWrap = document.getElementById("fdbGramReferenceWrap");
  if (unitType === 'tbsp' || unitType === 'piece') {
    wrap.style.display = '';
    if (gramRefWrap) gramRefWrap.style.display = 'none';
    document.getElementById("fdbUnitGrams").value = unitGrams || "";
    /* Back-convert per-100g values to per-unit for editing */
    if (unitGrams > 0) {
      const perUnit = unitGrams / 100;
      document.getElementById("fdbCal").value  = Math.round((food.calories_per_100g || food.cal  || 0) * perUnit * 10) / 10;
      document.getElementById("fdbPro").value  = Math.round((food.protein_per_100g  || food.protein || 0) * perUnit * 10) / 10;
      document.getElementById("fdbFat").value  = Math.round((food.fat_per_100g      || food.fat     || 0) * perUnit * 10) / 10;
      document.getElementById("fdbCarb").value = Math.round((food.carbs_per_100g    || food.carbs   || 0) * perUnit * 10) / 10;
    }
  } else {
    wrap.style.display = 'none';
    if (gramRefWrap) gramRefWrap.style.display = '';
    /* Reset gram ref to per100 for editing (values stored are always per-100g) */
    const per100Radio = document.querySelector('input[name="fdbGramRef"][value="per100"]');
    if (per100Radio) { per100Radio.checked = true; }
    const customWrap = document.getElementById("fdbCustomGramAmountWrap");
    if (customWrap) customWrap.style.display = 'none';
    document.querySelectorAll('.gram-ref-btn').forEach(b => b.classList.remove('active'));
    const firstBtn = document.querySelector('input[name="fdbGramRef"]:checked + .gram-ref-btn');
    if (firstBtn) firstBtn.classList.add('active');
    document.getElementById("fdbCal").value  = food.calories_per_100g || food.cal     || "";
    document.getElementById("fdbPro").value  = food.protein_per_100g  || food.protein || "";
    document.getElementById("fdbFat").value  = food.fat_per_100g      || food.fat     || "";
    document.getElementById("fdbCarb").value = food.carbs_per_100g    || food.carbs   || "";
  }

  fdbLivePreview();
  switchFdbTab("add");
}

function fdbCancelEdit() {
  fdbClearForm();
}

/* ─── 5. FORM HELPERS ─────────────────────────────────────────── */

function fdbClearForm() {
  ["fdbName","fdbNameEn","fdbEmoji","fdbCal","fdbPro","fdbFat","fdbCarb"].forEach(id => {
    document.getElementById(id).value = "";
  });
  document.getElementById("fdbIsVeg").checked = false;
  document.getElementById("fdbEditId").value  = "";
  document.getElementById("fdbCancelEdit").style.display = "none";
  document.getElementById("fdbSaveBtnLabel").textContent = "حفظ الطعام في قاعدة البيانات";
  document.getElementById("fdbPreview").classList.remove("visible");
  /* Reset unit */
  const gramRadio = document.querySelector('input[name="fdbUnit"][value="gram"]');
  if (gramRadio) { gramRadio.checked = true; }
  document.querySelectorAll('.fdb-unit-btn').forEach(b => b.classList.remove('active'));
  const gramBtn = document.querySelector('#fdbUnitOpt-gram .fdb-unit-btn');
  if (gramBtn) gramBtn.classList.add('active');
  document.getElementById("fdbUnitGramsWrap").style.display = "none";
  document.getElementById("fdbUnitGrams").value = "";
  /* Reset gram reference */
  const per100Radio = document.querySelector('input[name="fdbGramRef"][value="per100"]');
  if (per100Radio) { per100Radio.checked = true; }
  const customWrap = document.getElementById("fdbCustomGramAmountWrap");
  if (customWrap) customWrap.style.display = "none";
  const customAmtEl = document.getElementById("fdbCustomGramAmount");
  if (customAmtEl) customAmtEl.value = "";
  /* Update gram ref button visuals */
  document.querySelectorAll('.gram-ref-btn').forEach(b => b.classList.remove('active'));
  const firstGramRefBtn = document.querySelector('input[name="fdbGramRef"]:checked + .gram-ref-btn');
  if (firstGramRefBtn) firstGramRefBtn.classList.add('active');
  /* Show gram ref wrap (gram is default unit) */
  const gramRefWrap = document.getElementById("fdbGramReferenceWrap");
  if (gramRefWrap) gramRefWrap.style.display = '';
}

function fdbOnUnitChange() {
  const val = document.querySelector('input[name="fdbUnit"]:checked')?.value || 'gram';
  /* Update button visual styles */
  document.querySelectorAll('.fdb-unit-btn').forEach(b => b.classList.remove('active'));
  const activeOpt = document.querySelector(`#fdbUnitOpt-${val} .fdb-unit-btn`);
  if (activeOpt) activeOpt.classList.add('active');
  /* Show/hide unit grams input (tbsp/piece) */
  const wrap = document.getElementById("fdbUnitGramsWrap");
  wrap.style.display = (val === 'tbsp' || val === 'piece') ? '' : 'none';
  if (val === 'gram') document.getElementById("fdbUnitGrams").value = "";
  /* Show/hide gram reference selector (only for gram unit) */
  const gramRefWrap = document.getElementById("fdbGramReferenceWrap");
  if (gramRefWrap) gramRefWrap.style.display = (val === 'gram') ? '' : 'none';
  /* Reset gram ref to per100 when switching away from gram */
  if (val !== 'gram') {
    const per100Radio = document.querySelector('input[name="fdbGramRef"][value="per100"]');
    if (per100Radio) { per100Radio.checked = true; fdbOnGramRefChange(); }
  }
  fdbLivePreview();
}

function fdbOnGramRefChange() {
  const ref = document.querySelector('input[name="fdbGramRef"]:checked')?.value || 'per100';
  /* Update visual state of gram ref buttons */
  document.querySelectorAll('.gram-ref-btn').forEach(b => b.classList.remove('active'));
  const checked = document.querySelector('input[name="fdbGramRef"]:checked');
  if (checked) {
    const btn = checked.nextElementSibling;
    if (btn) btn.classList.add('active');
  }
  /* Show/hide custom gram amount input */
  const customWrap = document.getElementById("fdbCustomGramAmountWrap");
  if (customWrap) customWrap.style.display = (ref === 'custom') ? '' : 'none';
  if (ref === 'per100') {
    const customAmountEl = document.getElementById("fdbCustomGramAmount");
    if (customAmountEl) customAmountEl.value = "";
  }
  fdbLivePreview();
}

function fdbAutoCal() {
  // Auto-calculation disabled — user must enter calories manually
}

function fdbLivePreview() {
  const name = document.getElementById("fdbName").value.trim();
  const cal  = parseFloat(document.getElementById("fdbCal").value)  || 0;
  const pro  = parseFloat(document.getElementById("fdbPro").value)  || 0;
  const fat  = parseFloat(document.getElementById("fdbFat").value)  || 0;
  const carb = parseFloat(document.getElementById("fdbCarb").value) || 0;
  const preview = document.getElementById("fdbPreview");
  if (!name && !cal && !pro && !fat && !carb) {
    preview.classList.remove("visible"); return;
  }
  preview.classList.add("visible");

  const unitVal   = document.querySelector('input[name="fdbUnit"]:checked')?.value || 'gram';
  const unitGrams = parseFloat(document.getElementById("fdbUnitGrams").value) || 0;
  const gramRef   = document.querySelector('input[name="fdbGramRef"]:checked')?.value || 'per100';
  const customGramAmt = parseFloat(document.getElementById("fdbCustomGramAmount")?.value) || 0;

  let calDisplay, proDisplay, fatDisplay, carbDisplay;

  if ((unitVal === 'tbsp' || unitVal === 'piece') && unitGrams > 0) {
    const per100 = 100 / unitGrams;
    const unitLabel = unitVal === 'tbsp' ? 'معلقة' : 'حبة';
    calDisplay  = `${cal} (للـ${unitLabel}) = ${Math.round(cal * per100)} kcal/100g`;
    proDisplay  = `${pro}g`;
    fatDisplay  = `${fat}g`;
    carbDisplay = `${carb}g`;
  } else if (unitVal === 'gram' && gramRef === 'custom' && customGramAmt > 0) {
    /* Values entered are for customGramAmt grams → convert to per-100g */
    const per100 = 100 / customGramAmt;
    calDisplay  = `${cal} (لـ${customGramAmt}g) → ${Math.round(cal * per100)} kcal/100g`;
    proDisplay  = `${pro}g  → ${Math.round(pro * per100 * 10)/10}g/100g`;
    fatDisplay  = `${fat}g  → ${Math.round(fat * per100 * 10)/10}g/100g`;
    carbDisplay = `${carb}g → ${Math.round(carb * per100 * 10)/10}g/100g`;
  } else {
    /* Default: per 100g */
    calDisplay  = `${cal} kcal / 100g`;
    proDisplay  = `${pro}g`;
    fatDisplay  = `${fat}g`;
    carbDisplay = `${carb}g`;
  }

  document.getElementById("prevCal").textContent  = calDisplay;
  document.getElementById("prevPro").textContent  = proDisplay;
  document.getElementById("prevFat").textContent  = fatDisplay;
  document.getElementById("prevCarb").textContent = carbDisplay;
}

/* ─── 6. DB LIST RENDERING ────────────────────────────────────── */

let _fdbSearchQuery = "";

function fdbFilterList(q) {
  _fdbSearchQuery = (q || "").trim().toLowerCase();
  fdbRefreshList();
}

function fdbRefreshList() {
  const list  = document.getElementById("fdbList");
  const count = document.getElementById("fdbCount");
  if (!list) return;
  const all = getAllFdbFoods();
  if (count) count.textContent = all.length > 0 ? `${all.length} طعام` : "فارغة";
  const q = _fdbSearchQuery;
  const filtered = q
    ? all.filter(f =>
        (f.nameAr || f.name || "").toLowerCase().includes(q) ||
        (f.nameEn || "").toLowerCase().includes(q)
      )
    : all;

  if (!filtered.length) {
    if (!q) {
      list.innerHTML = `<div class="fdb-empty" style="text-align:center;padding:30px 16px">
        <div style="font-size:2rem;margin-bottom:10px">🍽</div>
        <div style="font-weight:600;margin-bottom:6px">قاعدة البيانات فارغة</div>
        <div style="font-size:.74rem;color:var(--text-muted)">اضغط على تبويب "إضافة / تعديل طعام" لإضافة طعامك الأول</div>
      </div>`;
    } else {
      list.innerHTML = `<div class="fdb-empty">لا توجد نتائج لـ "${q}"</div>`;
    }
    return;
  }

  list.innerHTML = filtered.map(f => {
    const cal  = f.calories_per_100g || f.cal     || 0;
    const pro  = f.protein_per_100g  || f.protein || 0;
    const fat  = f.fat_per_100g      || f.fat     || 0;
    const carb = f.carbs_per_100g    || f.carbs   || 0;
    const isUser = !!f.isUserDefined;

    /* Build unit info badge */
    let unitBadge = '';
    if (f.unitType && f.unitType !== 'gram' && f.unitGrams) {
      const uLabel = f.unitLabel || (f.unitType === 'tbsp' ? 'معلقة كبيرة' : 'حبة');
      const perUnit = f.unitGrams / 100;
      const calPerUnit = Math.round(cal * perUnit * 10) / 10;
      unitBadge = `<span style="font-size:.6rem;background:rgba(212,166,86,.12);border:1px solid var(--gold-dim);color:var(--gold);padding:1px 6px;border-radius:8px;margin-right:4px">
        ${uLabel} = ${f.unitGrams}g · ${calPerUnit} kcal
      </span>`;
    }

    return `
      <div class="fdb-item ${isUser ? "fdb-item--user" : ""}">
        <div class="fdb-item__emoji">${f.emoji || "🍽"}</div>
        <div class="fdb-item__info">
          <div class="fdb-item__name">${f.nameAr || f.name}${f.nameEn && f.nameEn !== (f.nameAr || f.name) ? ` · <span style="font-weight:400;color:var(--text-muted)">${f.nameEn}</span>` : ""}</div>
          <div class="fdb-item__macros">🔥 ${cal} kcal/100g · 🥩 ${pro}g · 🫒 ${fat}g · 🌾 ${carb}g</div>
          ${unitBadge ? `<div style="margin-top:3px">${unitBadge}</div>` : ''}
        </div>
        ${isUser ? `<span class="fdb-item__badge">مخصص</span>` : ""}
        <div class="fdb-item__actions">
          ${isUser ? `
            <button class="fdb-btn fdb-btn--edit" onclick="editFoodInDatabase('${f.id}')" title="تعديل">✏️</button>
            <button class="fdb-btn fdb-btn--del"  onclick="deleteFoodFromDatabase('${f.id}')" title="حذف">🗑</button>
          ` : ""}
        </div>
      </div>`;
  }).join("");
}

/* ─── 7. MODAL OPEN / CLOSE / TABS ───────────────────────────── */

function openFdbModal() {
  fdbClearForm();
  _fdbSearchQuery = "";
  const si = document.getElementById("fdbSearchInput");
  if (si) si.value = "";
  fdbRefreshList();
  document.getElementById("fdbModal").classList.add("open");
  lockScroll();
}

function closeFdbModal() {
  document.getElementById("fdbModal").classList.remove("open");
  unlockScroll();
}

function switchFdbTab(tab) {
  document.getElementById("fdbTabAdd").classList.toggle("active",    tab === "add");
  document.getElementById("fdbTabBrowse").classList.toggle("active", tab === "browse");
  document.getElementById("fdbPanelAdd").classList.toggle("active",    tab === "add");
  document.getElementById("fdbPanelBrowse").classList.toggle("active", tab === "browse");
  if (tab === "browse") fdbRefreshList();
}

/* ─── 8. MEAL CALCULATOR ─────────────────────────────────────── */

let _fdbMealItems = [];  // [{ rowId, foodId, grams, calculated }]
let _fdbRowCounter = 0;  // unique row id counter

/**
 * addItemToMeal(foodId, grams)
 * Core function: looks up food, runs calculateFoodByGrams, pushes to list.
 * Each call always adds a NEW row (no merging) so multiple items & duplicates work.
 */
function addItemToMeal(foodId, grams) {
  const food = getFdbFoodById(foodId);
  if (!food) { showToast("⚠️ الطعام غير موجود"); return; }
  if (!grams || grams <= 0) { showToast("⚠️ أدخل كمية صحيحة"); return; }

  const calculated = calculateFoodByGrams(food, grams);
  const rowId = ++_fdbRowCounter;

  _fdbMealItems.push({ rowId, foodId, grams, calculated });

  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

/** UI wrapper — reads the inline form */
function fdbMealAddItem() {
  const sel   = document.getElementById("fdbMealFoodSelect");
  const grams = parseFloat(document.getElementById("fdbMealGrams").value) || 0;
  if (!sel.value) { showToast("⚠️ اختر طعاماً أولاً"); return; }
  if (grams < 1)  { showToast("⚠️ أدخل كمية أكبر من صفر"); return; }
  addItemToMeal(sel.value, grams);
  /* keep selected food so user can quickly add another amount of same food */
  document.getElementById("fdbMealGrams").value = "100";
}

function fdbMealRemoveItem(rowId) {
  _fdbMealItems = _fdbMealItems.filter(i => i.rowId !== rowId);
  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

function fdbMealReset() {
  _fdbMealItems = [];
  _fdbRowCounter = 0;
  _fdbRenderMealItems();
  _fdbUpdateTotals();
}

function _fdbRenderMealItems() {
  const container = document.getElementById("fdbMealItemsList");
  const btn       = document.getElementById("fdbAddMealBtn");
  if (!container) return;

  if (!_fdbMealItems.length) {
    container.innerHTML = `<div class="fdb-empty">أضف أطعمة من القائمة أعلاه لبناء الوجبة وحساب إجمالياتها</div>`;
    if (btn) btn.disabled = true;
    return;
  }
  if (btn) btn.disabled = false;

  container.innerHTML = _fdbMealItems.map(({ rowId, foodId, grams, calculated: c }) => {
    const food = getFdbFoodById(foodId);
    if (!food) return "";
    return `
      <div class="fdb-meal-item">
        <div class="fdb-meal-item__emoji">${food.emoji || "🍽"}</div>
        <div class="fdb-meal-item__info">
          <div class="fdb-meal-item__name">${food.nameAr || food.name}
            <span style="font-weight:400;color:var(--text-muted)">(${grams}g)</span>
          </div>
          <div class="fdb-meal-item__calc">
            🔥 ${c.calories} kcal &nbsp;·&nbsp; 🥩 ${c.protein}g &nbsp;·&nbsp; 🫒 ${c.fat}g &nbsp;·&nbsp; 🌾 ${c.carbs}g
          </div>
        </div>
        <button class="fdb-meal-item__remove" onclick="fdbMealRemoveItem(${rowId})" title="حذف">✕</button>
      </div>`;
  }).join("");
}

function _fdbUpdateTotals() {
  const totals   = calculateMealTotals(_fdbMealItems);
  const row      = document.getElementById("fdbTotalsRow");
  const hasItems = _fdbMealItems.length > 0;
  if (row) row.style.display = hasItems ? "grid" : "none";
  if (!hasItems) return;
  document.getElementById("fdbTotalCal").textContent  = totals.calories;
  document.getElementById("fdbTotalPro").textContent  = totals.protein + "g";
  document.getElementById("fdbTotalFat").textContent  = totals.fat     + "g";
  document.getElementById("fdbTotalCarb").textContent = totals.carbs   + "g";
}

/** Commit all meal calculator items to the main FoodLog tracker */
function fdbMealCommit() {
  if (!_fdbMealItems.length) return;
  const target = document.getElementById("fdbBuilderTargetMeal").value;
  _fdbMealItems.forEach(({ foodId, grams }) => {
    const food = getFdbFoodById(foodId);
    if (food) FoodLog.add(target, food, grams);
  });
  const totals = calculateMealTotals(_fdbMealItems);
  showToast(`✓ أضيفت الوجبة (${totals.calories} kcal) إلى ${MEAL_LABELS[target] || target}`);
  fdbMealReset();
}

/* ─── 9. SYNC HELPERS ────────────────────────────────────────── */

function fdbRefreshBuilderSelect() {
  const sel = document.getElementById("fdbMealFoodSelect");
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = `<option value="">— اختر طعاماً من قاعدة البيانات —</option>`;
  getAllFdbFoods().forEach(f => {
    const opt = document.createElement("option");
    opt.value = f.id;
    const cal = f.calories_per_100g || f.cal || 0;
    let unitInfo = '';
    if (f.unitType && f.unitType !== 'gram' && f.unitGrams) {
      const uLabel = f.unitLabel || (f.unitType === 'tbsp' ? 'معلقة' : 'حبة');
      unitInfo = ` | ${uLabel}=${f.unitGrams}g`;
    }
    opt.textContent = `${f.emoji || ""} ${f.nameAr || f.name} (${cal} kcal/100g${unitInfo})`;
    sel.appendChild(opt);
  });
  if (cur) sel.value = cur;
}

function _fdbRefreshFoodModal() {
  if (document.getElementById("foodModal").classList.contains("open")) {
    filterFoods(document.getElementById("foodSearchInput").value || "");
  }
}

/* ─── 10. INIT HOOK ──────────────────────────────────────────── */
document.addEventListener("DOMContentLoaded", () => {
  /* User foods are the only source — no built-in DB to merge with */

  /* Close FDB modal on overlay click */
  const fdbModal = document.getElementById("fdbModal");
  if (fdbModal) {
    fdbModal.addEventListener("click", e => {
      if (e.target === fdbModal) closeFdbModal();
    });
  }

  /* Populate meal calculator select */
  fdbRefreshBuilderSelect();
  _fdbRenderMealItems();

  /* Init water tracker */
  waterRenderBottles();
});

/* ══════════════════════════════════════════════════════════════
   WATER TRACKER
   ══════════════════════════════════════════════════════════════
   State: number of filled 600ml bottles
   Target: 4 bottles = 2400ml (WHO daily recommendation)
   Persisted in localStorage under "waterTracker_v1"
   ══════════════════════════════════════════════════════════════ */

const WATER_BOTTLE_ML = 600;
const WATER_TARGET_ML = 2400; // 4 bottles

const WaterState = (() => {
  const KEY = "waterTracker_v1";

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  }

  let _bottles = 0;

  function _load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      /* Reset if it's a new day */
      if (p.date !== todayISO()) { _bottles = 0; _save(); return; }
      _bottles = p.bottles || 0;
    } catch(e) { _bottles = 0; }
  }

  function _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ date: todayISO(), bottles: _bottles }));
    } catch(e) {}
  }

  _load();

  return {
    get()       { return _bottles; },
    add()       { _bottles++; _save(); },
    remove()    { if (_bottles > 0) { _bottles--; _save(); } },
    reset()     { _bottles = 0; _save(); },
    totalML()   { return _bottles * WATER_BOTTLE_ML; },
  };
})();

function waterAddBottle() {
  WaterState.add();
  waterRenderBottles();
  showToast(`💧 ${WaterState.totalML()} مل — أحسنت!`);
}

function waterRemoveBottle() {
  WaterState.remove();
  waterRenderBottles();
}

function waterReset() {
  WaterState.reset();
  waterRenderBottles();
  showToast("تم مسح سجل الماء");
}

function waterRenderBottles() {
  const container = document.getElementById("waterBottles");
  if (!container) return;

  const filled    = WaterState.get();
  const totalML   = WaterState.totalML();
  const pct       = Math.min(100, Math.round((totalML / WATER_TARGET_ML) * 100));

  /* Update badge */
  const badge = document.getElementById("waterBadge");
  if (badge) badge.textContent = `${totalML} مل`;

  /* Update progress */
  const fill  = document.getElementById("waterProgressFill");
  const label = document.getElementById("waterProgressLabel");
  if (fill)  fill.style.width = `${pct}%`;
  if (label) label.textContent = `${totalML} / ${WATER_TARGET_ML} مل`;

  /* Render bottles */
  let html = "";
  for (let i = 0; i < Math.max(filled, 4); i++) {
    const isFilled = i < filled;
    html += `
      <div class="water-bottle-wrap" onclick="waterToggleBottle(${i})" title="${isFilled ? 'إزالة هذه الزجاجة' : 'تعليم كمكتملة'}">
        <div class="water-bottle ${isFilled ? 'filled' : ''}">
          <div class="water-bottle__cap"></div>
          <div class="water-bottle__fill"></div>
        </div>
        <span class="water-bottle__label">${i + 1}</span>
      </div>`;
  }

  /* Add bottle button */
  html += `
    <div class="water-add-wrap">
      <button class="water-add-btn" onclick="event.stopPropagation(); waterAddBottle()" title="إضافة زجاجة">＋</button>
      <span style="font-size:.58rem;color:var(--text-muted);font-weight:600;">600ml</span>
    </div>`;

  container.innerHTML = html;
}

function waterToggleBottle(index) {
  const filled = WaterState.get();
  /* If clicking the last filled bottle → remove, else add up to that index */
  if (index === filled - 1) {
    waterRemoveBottle();
  } else if (index >= filled) {
    /* Fill up to this bottle */
    const toAdd = index - filled + 1;
    for (let i = 0; i < toAdd; i++) WaterState.add();
    waterRenderBottles();
    showToast(`💧 ${WaterState.totalML()} مل — أحسنت!`);
  }
}

/* ══════════════════════════════════════════════════════════════
   EXCEL EXPORT
   ══════════════════════════════════════════════════════════════
   Exports:
     Sheet 1 — "سجل اليوم": each food entry with timestamp + meal
     Sheet 2 — "القيم الغذائية":  daily nutrition summary
   Uses pure JS to generate a proper .xlsx via the SheetJS-compatible
   CSV approach (no library needed — outputs .xls HTML table format
   that Excel opens natively).
   ══════════════════════════════════════════════════════════════ */

function exportToExcel() {
  const today = new Date();
  const dateStr = today.toLocaleDateString("ar-EG", {
    weekday: "long", year: "numeric", month: "long", day: "numeric"
  });
  const dateISO = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;

  const MEAL_NAME = { breakfast:"الإفطار", lunch:"الغداء", dinner:"العشاء", snacks:"خفيفة" };

  /* ── Collect all log entries with timestamps ── */
  const logRows = [];
  MEALS.forEach(meal => {
    FoodLog.entries[meal].forEach(({ food, grams, id }) => {
      /* id is a timestamp (Date.now()) — use it as time reference */
      const t = new Date(id);
      const timeStr = t.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
      const ratio   = grams / 100;
      logRows.push({
        time:    timeStr,
        meal:    MEAL_NAME[meal] || meal,
        nameAr:  food.nameAr || food.nameEn,
        nameEn:  food.nameEn || "",
        grams,
        cal:     Math.round(food.cal * ratio),
        protein: +(food.protein * ratio).toFixed(1),
        fat:     +(food.fat     * ratio).toFixed(1),
        carbs:   +(food.carbs   * ratio).toFixed(1),
      });
    });
  });

  /* Sort by time */
  logRows.sort((a, b) => a.time.localeCompare(b.time));

  /* ── Build HTML workbook (Excel-compatible multi-sheet) ── */
  const t = State.totals;
  const waterML  = WaterState.totalML();
  const calPct   = Math.min(100, Math.round((t.calories / TARGET_KCAL) * 100));

  const sheetLog = `
    <table>
      <tr>
        <th colspan="9" style="background:#1A6B3A;color:#fff;font-size:14pt;text-align:center;padding:8px">
          سجل وجبات يوم ${dateStr}
        </th>
      </tr>
      <tr style="background:#E8F5E9">
        <th style="padding:6px 10px;border:1px solid #ccc">الوقت</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الوجبة</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الطعام (عربي)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الطعام (إنجليزي)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الكمية (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">سعرات (kcal)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">بروتين (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">دهون (g)</th>
        <th style="padding:6px 10px;border:1px solid #ccc">كارب (g)</th>
      </tr>
      ${logRows.length ? logRows.map(r => `
        <tr>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.time}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.meal}</td>
          <td style="padding:5px 10px;border:1px solid #ddd">${r.nameAr}</td>
          <td style="padding:5px 10px;border:1px solid #ddd">${r.nameEn}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${r.grams}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#C8773A;font-weight:600">${r.cal}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#C8773A">${r.protein}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#D4944A">${r.fat}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;color:#357252">${r.carbs}</td>
        </tr>`).join("") : `
        <tr>
          <td colspan="9" style="padding:12px;text-align:center;color:#999;border:1px solid #ddd">
            لا توجد وجبات مسجلة لهذا اليوم
          </td>
        </tr>`}
      <!-- Totals row -->
      ${logRows.length ? `
      <tr style="background:#FFF3E4;font-weight:700">
        <td colspan="5" style="padding:6px 10px;border:1px solid #ccc;text-align:left">الإجمالي اليومي</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#C8773A">${t.calories}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#C8773A">${t.protein}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#D4944A">${t.fat}</td>
        <td style="padding:6px 10px;border:1px solid #ccc;text-align:center;color:#357252">${t.carbs}</td>
      </tr>` : ""}
    </table>`;

  const sheetNutrition = `
    <table>
      <tr>
        <th colspan="4" style="background:#1A3A6B;color:#fff;font-size:14pt;text-align:center;padding:8px">
          القيم الغذائية اليومية — ${dateStr}
        </th>
      </tr>

      <tr style="background:#E8EAF6">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">🔥 السعرات الحرارية</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">الهدف اليومي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${TARGET_KCAL} kcal</td>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">المُستهلك</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#C8773A">${t.calories} kcal</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">المتبقي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:${TARGET_KCAL - t.calories < 0 ? '#B84040' : '#357252'}">${TARGET_KCAL - t.calories} kcal</td>
        <td style="padding:5px 10px;border:1px solid #ddd;background:#FFF3E4">نسبة الاستهلاك</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${calPct}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#E8EAF6">
        <th style="padding:6px 10px;border:1px solid #ccc">العنصر الغذائي</th>
        <th style="padding:6px 10px;border:1px solid #ccc">المُستهلك</th>
        <th style="padding:6px 10px;border:1px solid #ccc">الهدف</th>
        <th style="padding:6px 10px;border:1px solid #ccc">النسبة</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🥩 بروتين</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#C8773A">${t.protein}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.protein}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.protein/MACRO_TARGETS.protein)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🫒 دهون</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#D4944A">${t.fat}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.fat}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.fat/MACRO_TARGETS.fat)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🌾 كربوهيدرات</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#357252">${t.carbs}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.carbs}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.carbs/MACRO_TARGETS.carbs)*100)}%</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">🥦 خضروات</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#4E8A35">${t.veg}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${MACRO_TARGETS.veg}g</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${Math.round((t.veg/MACRO_TARGETS.veg)*100)}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#E3F2FD">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">💧 الماء</th>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">عدد الزجاجات (600ml)</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#3B82F6">${WaterState.get()}</td>
        <td style="padding:5px 10px;border:1px solid #ddd">إجمالي الماء</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700;color:#3B82F6">${waterML} مل</td>
      </tr>
      <tr>
        <td style="padding:5px 10px;border:1px solid #ddd">الهدف اليومي</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${WATER_TARGET_ML} مل</td>
        <td style="padding:5px 10px;border:1px solid #ddd">نسبة الإنجاز</td>
        <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:700">${Math.min(100,Math.round((waterML/WATER_TARGET_ML)*100))}%</td>
      </tr>

      <tr><td colspan="4" style="padding:4px"></td></tr>

      <tr style="background:#F3E5F5">
        <th style="padding:6px 10px;border:1px solid #ccc" colspan="4">🍽 توزيع الوجبات</th>
      </tr>
      ${MEALS.map(meal => {
        const kcal = getMealCalories(meal);
        const entries = FoodLog.entries[meal].length;
        return `<tr>
          <td style="padding:5px 10px;border:1px solid #ddd">${MEAL_NAME[meal]}</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center;font-weight:600;color:#C8773A">${kcal} kcal</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">عدد الأصناف</td>
          <td style="padding:5px 10px;border:1px solid #ddd;text-align:center">${entries}</td>
        </tr>`;
      }).join("")}

      <tr><td colspan="4" style="padding:4px"></td></tr>
      <tr style="background:#F5F5F5">
        <td colspan="4" style="padding:6px 10px;border:1px solid #ccc;font-size:9pt;color:#999;text-align:center">
          تم التصدير بواسطة Meal Planner · ${dateStr}
        </td>
      </tr>
    </table>`;

  /* ── Wrap in Excel-compatible HTML workbook ── */
  const workbook = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:x="urn:schemas-microsoft-com:office:excel"
          xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="UTF-8">
      <!--[if gte mso 9]>
      <xml>
        <x:ExcelWorkbook>
          <x:ExcelWorksheets>
            <x:ExcelWorksheet>
              <x:Name>سجل اليوم</x:Name>
              <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
            </x:ExcelWorksheet>
            <x:ExcelWorksheet>
              <x:Name>القيم الغذائية</x:Name>
              <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
            </x:ExcelWorksheet>
          </x:ExcelWorksheets>
        </x:ExcelWorkbook>
      </xml>
      <![endif]-->
      <style>
        body { font-family: Arial, sans-serif; direction: rtl; }
        th   { font-weight: bold; }
      </style>
    </head>
    <body>
      <div id="sheet1">${sheetLog}</div>
      <div id="sheet2" style="page-break-before:always">${sheetNutrition}</div>
    </body>
    </html>`;

  /* ── Trigger download ── */
  const blob = new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = `meal-log-${dateISO}.xls`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast(`✓ تم تصدير السجل (${dateISO}.xls)`);
}

/* ══════════════════════════════════════════════
   THEME TOGGLE — Dark / Light Mode
══════════════════════════════════════════════ */
function applyTheme(mode, save = true) {
  const isLight = mode === 'light';

  /* Smooth transition flash */
  document.body.style.transition = 'background .3s ease, color .3s ease';
  setTimeout(() => { document.body.style.transition = ''; }, 400);

  document.body.classList.toggle('light-mode', isLight);

  const icon  = document.getElementById('themeIcon');
  const label = document.getElementById('themeLabel');

  if (icon && label) {
    if (isLight) {
      /* Show moon icon → click to go dark */
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
      label.textContent = 'داكن';
    } else {
      /* Show sun icon → click to go light */
      icon.innerHTML = '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>';
      label.textContent = 'فاتح';
    }
  }

  if (save) localStorage.setItem('mealplanner_theme', mode);
}

function toggleTheme() {
  const isLight = document.body.classList.contains('light-mode');
  applyTheme(isLight ? 'dark' : 'light');
}

/* Init theme after applyTheme is defined */
(function initTheme() {
  const saved = localStorage.getItem('mealplanner_theme') || 'dark';
  applyTheme(saved, false);
})();

/* ══════════════════════════════════════════════
   UX ENHANCEMENTS — JavaScript
══════════════════════════════════════════════ */

/* ── Meal section collapse ── */
function toggleMealCollapse(headerEl, e) {
  // Don't collapse when clicking buttons inside the header
  const ev = e || window.event;
  if (ev && ev.target && ev.target.closest('button')) return;
  const section = headerEl.closest('.meal-section');
  if (!section) return;
  section.classList.toggle('collapsed');
  // Save state
  const meal = section.dataset.meal;
  if (meal) {
    const collapsed = section.classList.contains('collapsed');
    try { localStorage.setItem('meal_collapsed_' + meal, collapsed ? '1' : '0'); } catch(e) {}
  }
}

// Restore collapse state on load
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.meal-section[data-meal]').forEach(section => {
    const meal = section.dataset.meal;
    try {
      if (localStorage.getItem('meal_collapsed_' + meal) === '1') {
        section.classList.add('collapsed');
      }
    } catch(e) {}
  });
});

/* ── Header calorie progress bar ── */
function updateHeaderCalBar() {
  const fill = document.getElementById('headerCalBarFill');
  if (!fill) return;
  const consumed  = parseInt(document.querySelector('[data-stat="consumed"]')?.textContent) || 0;
  const target    = parseInt(document.querySelector('[data-stat="target"]')?.textContent)   || 1;
  const pct = Math.min((consumed / target) * 100, 100);
  fill.style.width = pct + '%';
  fill.classList.toggle('over', consumed > target);
}

/* ── Stat value pop animation ── */
function popStatValue(statName) {
  const el = document.querySelector(`[data-stat="${statName}"]`);
  if (!el) return;
  el.classList.remove('pop');
  void el.offsetWidth; // reflow
  el.classList.add('pop');
  setTimeout(() => el.classList.remove('pop'), 400);
}

/* ── Override updateUI to add UX touches ── */
const _origRenderAll = null; // renderAll not defined in this version

/* ── Smooth-scroll to section when clicking stat cells ── */
document.addEventListener('DOMContentLoaded', () => {
  // Hook into stat updates via MutationObserver
  document.querySelectorAll('[data-stat]').forEach(el => {
    const obs = new MutationObserver(() => {
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
      setTimeout(() => el.classList.remove('pop'), 400);
      updateHeaderCalBar();
    });
    obs.observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Flash meal cal badge on update
  document.querySelectorAll('[data-field="cal-badge"]').forEach(el => {
    new MutationObserver(() => {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 600);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Bump meal item value boxes on update
  document.querySelectorAll('.meal-item__value[data-field="grams"]').forEach(el => {
    new MutationObserver(() => {
      const box = el.closest('.meal-item__value-box');
      if (!box) return;
      box.classList.remove('bump');
      void box.offsetWidth;
      box.classList.add('bump');
      setTimeout(() => box.classList.remove('bump'), 400);
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });

  // Smooth-scroll to dashboard on stat cell click
  document.querySelectorAll('.stat-cell--consumed').forEach(cell => {
    cell.style.cursor = 'pointer';
    cell.addEventListener('click', () => {
      document.querySelector('.dashboard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
});
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.key === 'n' || e.key === 'N') openNewDayConfirm?.();
  if (e.key === 't' || e.key === 'T') toggleTheme?.();
  if (e.key === 'Escape') {
    const openCount = document.querySelectorAll('.modal-overlay.open, .confirm-overlay.open, .picker-overlay.open').length;
    document.querySelectorAll('.modal-overlay.open, .confirm-overlay.open, .picker-overlay.open')
      .forEach(el => el.classList.remove('open'));
    /* إعادة تعيين قفل الـ scroll كاملاً */
    if (openCount > 0) {
      _scrollLockCount = 0;
      document.body.classList.remove('modal-open');
      document.body.style.top = '';
      window.scrollTo(0, _scrollY);
    }
    closeAllDropdowns?.();
    closeJsonModal?.();
  }
});

/* ── Water bottle click sound-like haptic via vibration ── */
function waterHaptic() {
  if (navigator.vibrate) navigator.vibrate(15);
}
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.water-bottle-wrap').forEach(el => {
    el.addEventListener('click', waterHaptic);
  });
  const waterAddBtn = document.querySelector('.water-ctrl-btn');
  if (waterAddBtn) waterAddBtn.addEventListener('click', waterHaptic);
});

/* ══════════════════════════════════════════════════════════════
   JSON BACKUP & RESTORE SYSTEM
   ══════════════════════════════════════════════════════════════
   Exports a structured JSON with a type discriminator so the
   importer can validate and merge selectively.

   Schema:
   {
     type:      "mealplanner-backup",
     version:   1,
     exportedAt: ISO timestamp,
     scope:     "full" | "today" | "history" | "customMeals" | "userFoods",
     today?:    { date, entries: { meal: [{eid, fid, grams}] } },
     history?:  [ ...day objects ],
     customMeals?: [ ...custom meal objects ],
     userFoods?: [ ...user-defined food objects ],
   }
   ══════════════════════════════════════════════════════════════ */

/* ─── Modal open / close / tabs ─────────────────────────────── */
function openJsonModal() {
  switchJsonTab('export');
  document.getElementById('jsonImportText').value = '';
  document.getElementById('jsonImportWarning').classList.remove('show');
  document.getElementById('jsonModal').classList.add('open');
  lockScroll();
}

function closeJsonModal() {
  document.getElementById('jsonModal').classList.remove('open');
  unlockScroll();
}

function switchJsonTab(tab) {
  const isExport = tab === 'export';
  document.getElementById('jsonTabExport').classList.toggle('active', isExport);
  document.getElementById('jsonTabImport').classList.toggle('active', !isExport);
  document.getElementById('jsonPanelExport').style.display = isExport ? '' : 'none';
  document.getElementById('jsonPanelImport').style.display = isExport ? 'none' : '';
  if (!isExport) {
    document.getElementById('jsonImportWarning').classList.add('show');
  }
}

/* ─── Helpers ────────────────────────────────────────────────── */
function _jsonDownload(obj, filename) {
  const json = JSON.stringify(obj, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function _jsonSerialiseToday() {
  const entries = {};
  MEALS.forEach(meal => {
    entries[meal] = FoodLog.entries[meal].map(({ id, food, grams }) => ({
      eid: id, fid: food.id, grams,
      /* embed food snapshot for portability */
      foodSnapshot: {
        nameAr: food.nameAr, nameEn: food.nameEn, emoji: food.emoji,
        cal: food.cal, protein: food.protein, fat: food.fat,
        carbs: food.carbs, isVeg: food.isVeg,
      },
    }));
  });
  return { date: Storage.todayISO(), entries };
}

/* ─── EXPORT functions ───────────────────────────────────────── */
function jsonExportToday() {
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'today',
    today: _jsonSerialiseToday(),
  };
  _jsonDownload(payload, `mealplanner-today-${Storage.todayISO()}.json`);
  showToast('✓ تم تصدير سجل اليوم كـ JSON');
  closeJsonModal();
}

function jsonExportHistory() {
  const days = HistoryDB.getAll();
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'history',
    history: days,
  };
  _jsonDownload(payload, `mealplanner-history-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${days.length} يوم من السجل`);
  closeJsonModal();
}

function jsonExportCustomMeals() {
  const meals = CustomMealDB.getAll();
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'customMeals',
    customMeals: meals,
  };
  _jsonDownload(payload, `mealplanner-customeals-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${meals.length} وجبة مركبة`);
  closeJsonModal();
}

function jsonExportUserFoods() {
  const foods = getAllFdbFoods();
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'userFoods',
    userFoods: foods,
  };
  _jsonDownload(payload, `mealplanner-userfoods-${Storage.todayISO()}.json`);
  showToast(`✓ تم تصدير ${foods.length} طعام مخصص`);
  closeJsonModal();
}

function jsonExportAll() {
  const payload = {
    type: 'mealplanner-backup', version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'full',
    today: _jsonSerialiseToday(),
    history: HistoryDB.getAll(),
    customMeals: CustomMealDB.getAll(),
    userFoods: _fdbUserFoods || [],
  };
  _jsonDownload(payload, `mealplanner-full-backup-${Storage.todayISO()}.json`);
  showToast('✓ تم تصدير نسخة احتياطية كاملة');
  closeJsonModal();
}

/* ─── IMPORT functions ───────────────────────────────────────── */
function jsonHandleFileImport(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    document.getElementById('jsonImportText').value = e.target.result;
    showToast(`📁 تم تحميل: ${file.name}`);
  };
  reader.onerror = () => showToast('⚠️ تعذّر قراءة الملف');
  reader.readAsText(file);
  /* Reset so same file can be re-selected */
  event.target.value = '';
}

function jsonImportFromText() {
  const raw = document.getElementById('jsonImportText').value.trim();
  if (!raw) { showToast('⚠️ أدخل JSON أولاً'); return; }

  let data;
  try {
    data = JSON.parse(raw);
  } catch(e) {
    showToast('⚠️ JSON غير صالح — تحقق من التنسيق');
    return;
  }

  /* Validate */
  if (data.type !== 'mealplanner-backup') {
    showToast('⚠️ هذا الملف ليس نسخة احتياطية من Meal Planner');
    return;
  }

  const scope = data.scope || 'full';
  let imported = [];

  try {
    /* ── Import today's food log ── */
    if (data.today && (scope === 'full' || scope === 'today')) {
      const todayData = data.today;
      /* Build a lookup from user-defined foods only */
      const allFoods = {};
      (_fdbUserFoods || []).forEach(f => (allFoods[f.id] = f));

      MEALS.forEach(meal => {
        const rows = (todayData.entries || {})[meal] || [];
        FoodLog.entries[meal] = rows.map(({ eid, fid, grams, foodSnapshot }) => {
          /* Try to resolve from DB; fall back to embedded snapshot */
          let food = allFoods[fid];
          if (!food && foodSnapshot) {
            food = { id: fid, ...foodSnapshot };
          }
          if (!food) return null;
          return { id: eid || Date.now(), food, grams };
        }).filter(Boolean);
        FoodLog._syncMealMacrosQuiet(meal);
        renderFoodLog(meal);
        syncResetBtn(meal);
      });
      updateAll();
      Storage.save();
      imported.push('سجل اليوم');
    }

    /* ── Import history ── */
    if (data.history && Array.isArray(data.history) &&
        (scope === 'full' || scope === 'history')) {
      /* Merge: keep existing days not in import */
      const existingDays = HistoryDB.getAll();
      const importedDates = new Set(data.history.map(d => d.date));
      const merged = [
        ...data.history,
        ...existingDays.filter(d => !importedDates.has(d.date)),
      ].sort((a, b) => b.date.localeCompare(a.date));
      /* Persist via HistoryDB internals — use private key directly */
      try {
        localStorage.setItem('mealplanner_history_v1', JSON.stringify(merged));
      } catch(e) {}
      _historyUpdateFab();
      imported.push(`السجل التاريخي (${data.history.length} يوم)`);
    }

    /* ── Import custom meals ── */
    if (data.customMeals && Array.isArray(data.customMeals) &&
        (scope === 'full' || scope === 'customMeals')) {
      data.customMeals.forEach(m => CustomMealDB.save(m));
      renderCustomMealsSection();
      imported.push(`الوجبات المركبة (${data.customMeals.length})`);
    }

    /* ── Import user foods ── */
    if (data.userFoods && Array.isArray(data.userFoods) &&
        (scope === 'full' || scope === 'userFoods')) {
      data.userFoods.forEach(f => {
        if (!_fdbUserFoods.find(x => x.id === f.id)) {
          _fdbUserFoods.push(f);
        }
      });
      saveFoodDatabase();
      fdbRefreshBuilderSelect();
      imported.push(`الأطعمة المخصصة (${data.userFoods.length})`);
    }

    if (imported.length) {
      showToast(`✓ تم استيراد: ${imported.join(' · ')}`);
      document.getElementById('jsonImportText').value = '';
      closeJsonModal();
    } else {
      showToast('⚠️ لم يتم استيراد أي بيانات — تحقق من نوع الملف');
    }
  } catch(err) {
    console.error('JSON import error:', err);
    showToast('⚠️ حدث خطأ أثناء الاستيراد: ' + err.message);
  }
}

/* Close JSON modal on overlay click */
document.addEventListener('DOMContentLoaded', () => {
  const m = document.getElementById('jsonModal');
  if (m) m.addEventListener('click', e => { if (e.target === m) closeJsonModal(); });
});

/* ══════════════════════════════════════════════════════════════ */

/* ── Init header bar on load ── */
window.addEventListener('load', () => {
  setTimeout(updateHeaderCalBar, 100);
});

/* ══════════════════════════════════════════════
   ✨ CREATIVE ENHANCEMENTS JS
══════════════════════════════════════════════ */

/* ── Floating Particles ── */
(function initParticles() {
  const canvas = document.getElementById('particleCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let particles = [];
  let raf;

  function resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const COLORS = [
    'rgba(212,166,86,', 'rgba(61,170,114,',
    'rgba(91,141,212,', 'rgba(154,106,184,'
  ];

  function spawn() {
    const c = COLORS[Math.floor(Math.random() * COLORS.length)];
    particles.push({
      x: Math.random() * canvas.width,
      y: canvas.height + 10,
      r: Math.random() * 2 + .5,
      speed: Math.random() * .4 + .15,
      drift: (Math.random() - .5) * .3,
      alpha: Math.random() * .35 + .05,
      color: c,
      life: 1,
    });
  }

  let spawnTimer = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    spawnTimer++;
    if (spawnTimer % 28 === 0 && particles.length < 40) spawn();

    particles = particles.filter(p => {
      p.y -= p.speed;
      p.x += p.drift;
      p.alpha -= .0003;
      if (p.y < -10 || p.alpha <= 0) return false;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color + p.alpha + ')';
      ctx.fill();
      return true;
    });
    raf = requestAnimationFrame(tick);
  }
  tick();
})();

/* ── Motivational Quotes ── */
const QUOTES = [
  'جسدك يسمعك، أطعمه بحكمة.',
  'كل وجبة متوازنة هي خطوة نحو أهدافك.',
  'الصحة ليست وجهة، بل رحلة يومية.',
  'ما تأكله اليوم يتحدث غداً.',
  'الانضباط الغذائي هو أجمل أشكال الاعتناء بالنفس.',
  'الجسم القوي يبدأ بقرارات صغيرة متراكمة.',
  'استثمارك في تغذيتك هو أفضل استثمار.',
  'كل وجبة فرصة لإعادة البدء بشكل صحيح.',
  'لا توجد وجبة مثالية، فقط خيارات أفضل.',
  'تتبّع طعامك = فهم نفسك أعمق.',
];
let quoteIdx = 0;
function rotateQuote() {
  quoteIdx = (quoteIdx + 1) % QUOTES.length;
  const el = document.getElementById('quoteText');
  if (!el) return;
  el.style.opacity = '0';
  el.style.transform = 'translateY(-4px)';
  setTimeout(() => {
    el.textContent = QUOTES[quoteIdx];
    el.style.opacity = '1';
    el.style.transform = 'translateY(0)';
    el.style.transition = 'opacity .3s, transform .3s';
  }, 200);
}
// Random start
quoteIdx = Math.floor(Math.random() * QUOTES.length);
document.addEventListener('DOMContentLoaded', () => {
  const el = document.getElementById('quoteText');
  if (el) el.textContent = QUOTES[quoteIdx];
});

/* ── Streak Banner ── */
function updateStreakBanner() {
  const days = HistoryDB ? HistoryDB.getAll() : [];
  let streak = 0;
  if (days.length > 0) {
    const today = Storage.todayISO();
    // Check if today's data exists
    const hasToday = days.some(d => d.date === today) || true; // always count today
    streak = 1;
    const sorted = days.map(d => d.date).sort().reverse();
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = new Date(sorted[i]);
      const b = new Date(sorted[i + 1]);
      const diff = (a - b) / 86400000;
      if (diff === 1) streak++;
      else break;
    }
  }

  const countEl = document.getElementById('streakCount');
  const titleEl = document.getElementById('streakTitle');
  const subEl   = document.getElementById('streakSub');
  const fireEl  = document.getElementById('streakFire');

  if (!countEl) return;
  countEl.textContent = streak;

  if (streak === 0) {
    titleEl.textContent = 'ابدأ رحلتك اليوم!';
    subEl.textContent   = 'سجّل وجباتك يومياً للحفاظ على سلسلة إنجازاتك';
    fireEl.textContent  = '🌱';
  } else if (streak < 3) {
    titleEl.textContent = 'بداية رائعة!';
    subEl.textContent   = `${streak} يوم متتالي — استمر وابنِ العادة`;
    fireEl.textContent  = '🔥';
  } else if (streak < 7) {
    titleEl.textContent = 'أنت في القمة!';
    subEl.textContent   = `${streak} أيام متتالية — لا تتوقف`;
    fireEl.textContent  = '🔥';
  } else {
    titleEl.textContent = 'أسبوع كامل! أسطورة!';
    subEl.textContent   = `${streak} يوم — أنت بطل التغذية الصحية`;
    fireEl.textContent  = '⚡';
  }
}
document.addEventListener('DOMContentLoaded', () => setTimeout(updateStreakBanner, 500));

/* ── Macro Donut Chart ── */
function updateMacroDonut() {
  const p = parseFloat(document.getElementById('sumProtein')?.textContent) || 0;
  const f = parseFloat(document.getElementById('sumFat')?.textContent)    || 0;
  const c = parseFloat(document.getElementById('sumCarbs')?.textContent)  || 0;

  const pCal = p * 4, fCal = f * 9, cCal = c * 4;
  const total = pCal + fCal + cCal;
  const circ  = 2 * Math.PI * 28; // 175.9

  const donutP = document.getElementById('donutProtein');
  const donutF = document.getElementById('donutFat');
  const donutC = document.getElementById('donutCarbs');

  if (total === 0) {
    [donutP, donutF, donutC].forEach(el => el && (el.style.strokeDasharray = `0 ${circ}`));
    document.getElementById('donutValP').textContent = '0g';
    document.getElementById('donutValF').textContent = '0g';
    document.getElementById('donutValC').textContent = '0g';
    document.getElementById('donutPctP').textContent = '0%';
    document.getElementById('donutPctF').textContent = '0%';
    document.getElementById('donutPctC').textContent = '0%';
    return;
  }

  const pArc = (pCal / total) * circ;
  const fArc = (fCal / total) * circ;
  const cArc = (cCal / total) * circ;

  // Offset each slice
  const pOffset = 0;
  const fOffset = pArc;
  const cOffset = pArc + fArc;

  function setSlice(el, arc, offset) {
    if (!el) return;
    el.style.strokeDasharray = `${arc} ${circ - arc}`;
    el.style.strokeDashoffset = -offset;
    el.setAttribute('transform', `rotate(-90 35 35)`);
  }

  // Use stroke-dashoffset trick for pie slices
  if (donutP) { donutP.style.strokeDasharray = `${pArc} ${circ}`; donutP.style.strokeDashoffset = 0; }
  if (donutF) { donutF.style.strokeDasharray = `${fArc} ${circ}`; donutF.style.strokeDashoffset = -pArc; }
  if (donutC) { donutC.style.strokeDasharray = `${cArc} ${circ}`; donutC.style.strokeDashoffset = -(pArc + fArc); }

  document.getElementById('donutValP').textContent = p.toFixed(0) + 'g';
  document.getElementById('donutValF').textContent = f.toFixed(0) + 'g';
  document.getElementById('donutValC').textContent = c.toFixed(0) + 'g';
  document.getElementById('donutPctP').textContent = ((pCal/total)*100).toFixed(0) + '%';
  document.getElementById('donutPctF').textContent = ((fCal/total)*100).toFixed(0) + '%';
  document.getElementById('donutPctC').textContent = ((cCal/total)*100).toFixed(0) + '%';
}

/* ── Pacing Bar ── */
function updatePacingBar() {
  const now   = new Date();
  const hours = now.getHours() + now.getMinutes() / 60;
  const dayPct = Math.min(hours / 24, 1);

  const target   = parseInt(document.querySelector('[data-stat="target"]')?.textContent) || 1460;
  const consumed = parseInt(document.querySelector('[data-stat="consumed"]')?.textContent) || 0;
  const expected = Math.round(target * dayPct);
  const diff     = consumed - expected;

  const fill    = document.getElementById('pacingBarFill');
  const marker  = document.getElementById('pacingMarker');
  const hint    = document.getElementById('pacingHint');

  const consumedPct = Math.min((consumed / target) * 100, 100);
  if (fill)   { fill.style.width = consumedPct + '%'; }
  if (marker) { marker.style.right = (100 - dayPct * 100) + '%'; }

  if (hint) {
    if (consumed === 0) {
      hint.textContent = 'لم تُسجَّل وجبات بعد';
      hint.style.color = 'var(--text-muted)';
    } else if (Math.abs(diff) < 50) {
      hint.textContent = '✓ وتيرة ممتازة';
      hint.style.color = 'var(--carbs)';
    } else if (diff > 0) {
      hint.textContent = `+${diff} سعرة فوق المتوقع`;
      hint.style.color = 'var(--gold)';
    } else {
      hint.textContent = `${Math.abs(diff)} سعرة دون المتوقع`;
      hint.style.color = 'var(--text-secondary)';
    }
  }
}

/* ── Celebration / Confetti ── */
let _celebratedAt = 0;
let _confettiParticles = [];
let _confettiRaf;

function launchConfetti() {
  const canvas = document.getElementById('confettiCanvas');
  if (!canvas) return;
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext('2d');
  _confettiParticles = [];
  const COLORS = ['#D4A656','#3DAA72','#5B8DD4','#9A6AB8','#E8903A','#E8C276'];
  for (let i = 0; i < 120; i++) {
    _confettiParticles.push({
      x: Math.random() * canvas.width,
      y: -10, r: Math.random() * 6 + 3,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      speed: Math.random() * 4 + 2,
      drift: (Math.random() - .5) * 2,
      spin: Math.random() * .3 - .15,
      angle: 0,
      opacity: 1,
    });
  }

  cancelAnimationFrame(_confettiRaf);
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    _confettiParticles = _confettiParticles.filter(p => {
      p.y += p.speed; p.x += p.drift; p.angle += p.spin;
      p.opacity -= .005;
      if (p.y > canvas.height + 20 || p.opacity <= 0) return false;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.globalAlpha = p.opacity;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * .4);
      ctx.restore();
      return true;
    });
    if (_confettiParticles.length > 0) _confettiRaf = requestAnimationFrame(draw);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  draw();
}

function checkGoalCelebration(consumed, target) {
  if (!target || consumed < target) return;
  const now = Date.now();
  if (now - _celebratedAt < 60000) return; // debounce 1 min
  _celebratedAt = now;

  const overlay = document.getElementById('celebrationOverlay');
  const emoji   = document.getElementById('celebEmoji');
  const title   = document.getElementById('celebTitle');
  const body    = document.getElementById('celebBody');

  if (consumed > target * 1.1) {
    emoji.textContent = '⚠️';
    title.textContent = 'تجاوزت الهدف!';
    body.textContent  = `تناولت ${consumed} سعرة من ${target}. تذكّر التوازن غداً.`;
  } else {
    emoji.textContent = '🎯';
    title.textContent = 'هدف اليوم اكتمل!';
    body.textContent  = `أحسنت! ${consumed} سعرة — وصلت لهدفك اليوم 💪`;
    launchConfetti();
  }

  overlay.classList.add('show');
  setTimeout(() => overlay.classList.remove('show'), 3500);
}

/* ── Target Editor ── */
const TARGET_KEY = 'mealplanner_custom_target';
function openTargetEditor() {
  const current = parseInt(localStorage.getItem(TARGET_KEY)) ||
    parseInt(document.querySelector('[data-stat="target"]')?.textContent) || 1460;
  const slider = document.getElementById('targetSlider');
  const valEl  = document.getElementById('targetSliderVal');
  if (slider) { slider.value = current; updateSliderBackground(slider); }
  if (valEl)  valEl.textContent = current;
  document.querySelectorAll('.target-preset-btn').forEach(btn => {
    btn.classList.toggle('active', parseInt(btn.textContent) === current);
  });
  document.getElementById('targetEditor').classList.add('open');
  lockScroll();
}
function closeTargetEditor() {
  document.getElementById('targetEditor').classList.remove('open');
  unlockScroll();
}
function onTargetSliderInput(slider) {
  const v = parseInt(slider.value);
  document.getElementById('targetSliderVal').textContent = v;
  updateSliderBackground(slider);
  document.querySelectorAll('.target-preset-btn').forEach(btn =>
    btn.classList.toggle('active', parseInt(btn.textContent) === v));
}
function updateSliderBackground(slider) {
  const min = parseFloat(slider.min), max = parseFloat(slider.max);
  const val = parseFloat(slider.value);
  const pct = ((val - min) / (max - min) * 100).toFixed(1) + '%';
  slider.style.setProperty('--pct', pct);
  slider.style.background = `linear-gradient(90deg, var(--gold-dim) ${pct}, var(--surface-3) ${pct})`;
}
function setTargetPreset(val) {
  const slider = document.getElementById('targetSlider');
  const valEl  = document.getElementById('targetSliderVal');
  if (slider) { slider.value = val; updateSliderBackground(slider); }
  if (valEl)  valEl.textContent = val;
  document.querySelectorAll('.target-preset-btn').forEach(btn =>
    btn.classList.toggle('active', parseInt(btn.textContent) === val));
}
function saveTargetFromEditor() {
  const val = parseInt(document.getElementById('targetSlider')?.value) || 1460;
  localStorage.setItem(TARGET_KEY, val);
  // Update all target displays
  document.querySelectorAll('[data-stat="target"]').forEach(el => el.textContent = val);
  if (typeof updateAll === 'function') updateAll();
  closeTargetEditor();
  showToast(`✓ تم حفظ الهدف: ${val} سعرة`);
}
// Close on overlay click
document.addEventListener('DOMContentLoaded', () => {
  const te = document.getElementById('targetEditor');
  if (te) te.addEventListener('click', e => { if (e.target === te) closeTargetEditor(); });

  // Load saved target
  const saved = localStorage.getItem(TARGET_KEY);
  if (saved) {
    document.querySelectorAll('[data-stat="target"]').forEach(el => el.textContent = saved);
  }
});

/* ── Ripple Effect ── */
function addRipple(e) {
  const btn = e.currentTarget;
  btn.classList.add('ripple-host');
  const r = document.createElement('span');
  r.className = 'ripple';
  const rect = btn.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  r.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX-rect.left-size/2}px;top:${e.clientY-rect.top-size/2}px`;
  btn.appendChild(r);
  setTimeout(() => r.remove(), 600);
}
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.modal-add-btn, .new-day-btn, .fdb-btn, .water-ctrl-btn, .qty-btn').forEach(btn => {
    btn.addEventListener('click', addRipple);
  });
});

/* ── Animated number counting ── */
function animateNumber(el, from, to, duration = 400) {
  if (!el || from === to) return;
  const start = performance.now();
  const range = to - from;
  function step(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(from + range * ease);
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ── Hook into updateAll to sync new features ── */
// Override updateAll globally after load (when the original function is defined)
window.addEventListener('load', () => {
  if (typeof updateAll === 'function') {
    const _origUpdateAll = updateAll;
    window.updateAll = function() {
      _origUpdateAll();
      setTimeout(() => {
        updateMacroDonut();
        updatePacingBar();

        const consumed = parseInt(document.querySelector('[data-stat="consumed"]')?.textContent) || 0;
        const target   = parseInt(localStorage.getItem(TARGET_KEY)) ||
          parseInt(document.querySelector('[data-stat="target"]')?.textContent) || 1460;
        checkGoalCelebration(consumed, target);

        // Ring color state
        const ringFill  = document.getElementById('ringFill');
        const dashboard = document.getElementById('nutritionDashboard');
        const pct = target > 0 ? consumed / target : 0;
        if (ringFill) {
          ringFill.classList.toggle('goal-reached', pct >= 1 && pct <= 1.1);
          ringFill.classList.toggle('goal-over',    pct > 1.1);
        }
        if (dashboard) {
          dashboard.classList.toggle('goal-reached', pct >= 0.98 && pct <= 1.05);
        }
      }, 60);
    };
  }

  // Initial calls
  setTimeout(() => {
    updateMacroDonut();
    updatePacingBar();
    updateStreakBanner();
  }, 300);

  // Update pacing every minute
  setInterval(updatePacingBar, 60000);
});

/* ── Keyboard shortcuts ── */
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  const hint = document.getElementById('kbdHint');
  if (e.key === 't' || e.key === 'T') {
    openTargetEditor();
    if (hint) { hint.textContent = 'T — تعديل الهدف'; showKbdHint(); }
  }
  if (e.key === 'q' || e.key === 'Q') {
    rotateQuote();
    if (hint) { hint.textContent = 'Q — اقتباس جديد'; showKbdHint(); }
  }
  if (e.key === 'Escape') {
    closeTargetEditor();
    document.getElementById('celebrationOverlay')?.classList.remove('show');
  }
});
let kbdHintTimer;
function showKbdHint() {
  const el = document.getElementById('kbdHint');
  if (!el) return;
  el.classList.add('show');
  clearTimeout(kbdHintTimer);
  kbdHintTimer = setTimeout(() => el.classList.remove('show'), 2000);
}



/* ── Food log calorie pill injection ── */
// We patch renderFoodLog after the page fully loads (so the original is defined)
window.addEventListener('load', () => {
  if (typeof renderFoodLog !== 'function') return;
  const _origRL = renderFoodLog;

  window.renderFoodLog = function(meal) {
    // Call original first (sets innerHTML)
    _origRL(meal);

    // Then inject cal pills into the freshly-rendered items
    const container = document.querySelector(`[data-meal="${meal}"][data-field="food-log"]`);
    if (!container) return;

    container.querySelectorAll('.food-log-item').forEach(item => {
      // Skip if pill already exists
      if (item.querySelector('.food-log-item__cal-pill')) return;

      // Get cal value from the existing .food-log-item__cal div
      const calDiv = item.querySelector('.food-log-item__cal');
      if (!calDiv) return;

      const calText  = calDiv.textContent.trim();          // e.g. "230 kcal"
      const calMatch = calText.match(/(\d+)/);
      if (!calMatch) return;

      // Build pill
      const pill = document.createElement('span');
      pill.className   = 'food-log-item__cal-pill';
      pill.textContent = calMatch[1] + ' kcal';

      // Insert pill before the remove button (safe DOM insertion)
      const removeBtn = item.querySelector('.food-log-item__remove');
      if (removeBtn && removeBtn.parentNode) {
        removeBtn.parentNode.insertBefore(pill, removeBtn);
      }
    });
  };
});


/* ════════════════════════════════════════════════════════════════
   SMART RECOMMENDATION ENGINE
   ════════════════════════════════════════════════════════════════

   Architecture:
   ─────────────
   SmartEngine
     ├─ _targetMeal           — which meal to suggest adding to
     ├─ computeRemaining()    — calculates macro deficit vs targets
     ├─ scoreFoods()          — professional scoring algorithm
     ├─ getRecommendations()  — returns top-N scored suggestions
     ├─ renderSuggestions()   — updates the UI section
     └─ refresh()             — manual refresh trigger

   Hooks into:
     updateAll() → SmartEngine.renderSuggestions() (auto live update)
   ════════════════════════════════════════════════════════════════ */

const SmartEngine = (() => {
  'use strict';

  /* ── State ── */
  let _targetMeal = 'breakfast';
  let _renderTimer = null;

  /* ── Weights for scoring algorithm ── */
  const MACRO_WEIGHTS = { protein: 1.4, fat: 1.2, carbs: 1.0, calories: 0.9 };

  /* ── Reason tag config ── */
  const REASON_TAGS = {
    highProtein:   { label: '💪 High Protein',    style: 'background:rgba(232,144,58,.15);color:var(--protein);border-color:rgba(232,144,58,.25)' },
    highFat:       { label: '🫒 High Fat',         style: 'background:rgba(212,166,86,.15);color:var(--fat);border-color:rgba(212,166,86,.25)' },
    highCarbs:     { label: '🌾 High Carbs',       style: 'background:rgba(61,170,114,.15);color:var(--carbs);border-color:rgba(61,170,114,.25)' },
    lightSnack:    { label: '🍃 Light Snack',      style: 'background:rgba(93,184,84,.12);color:#5DB854;border-color:rgba(93,184,84,.22)' },
    balanced:      { label: '⚖️ Balanced',         style: 'background:rgba(91,141,212,.12);color:var(--dinner);border-color:rgba(91,141,212,.22)' },
    fineTuning:    { label: '🎯 Fine Tuning',      style: 'background:rgba(154,106,184,.12);color:#C49CE8;border-color:rgba(154,106,184,.22)' },
    bestMatch:     { label: '✨ Best Match',       style: 'background:rgba(212,166,86,.12);color:var(--gold);border-color:rgba(212,166,86,.22)' },
  };

  /* ─────────────────────────────────────────────
     1. computeRemaining()
     Returns remaining macros vs targets.
     Negative = already exceeded.
  ───────────────────────────────────────────── */
  function computeRemaining() {
    const t = State.totals;
    return {
      protein:  Math.max(0, MACRO_TARGETS.protein - t.protein),
      fat:      Math.max(0, MACRO_TARGETS.fat     - t.fat),
      carbs:    Math.max(0, MACRO_TARGETS.carbs   - t.carbs),
      calories: Math.max(0, TARGET_KCAL           - t.calories),
      /* raw (can be negative — used for overshoot detection) */
      proteinRaw: MACRO_TARGETS.protein - t.protein,
      fatRaw:     MACRO_TARGETS.fat     - t.fat,
      carbsRaw:   MACRO_TARGETS.carbs   - t.carbs,
      calRaw:     TARGET_KCAL           - t.calories,
    };
  }

  /* ─────────────────────────────────────────────
     2. classifyDeficit(rem)
     Determines the primary deficit type.
  ───────────────────────────────────────────── */
  function classifyDeficit(rem) {
    const totalRemCal = rem.calories;
    const prot10 = MACRO_TARGETS.protein * 0.10;
    const fat10  = MACRO_TARGETS.fat     * 0.10;
    const carb10 = MACRO_TARGETS.carbs   * 0.10;
    const isFine = rem.protein < prot10 && rem.fat < fat10 && rem.carbs < carb10;
    const isLight = totalRemCal < 200;
    const dominated = { protein: rem.protein, fat: rem.fat, carbs: rem.carbs };
    const maxKey = Object.keys(dominated).reduce((a, b) =>
      dominated[a] / MACRO_TARGETS[a] > dominated[b] / MACRO_TARGETS[b] ? a : b
    );
    const allAchieved = rem.protein <= 0 && rem.fat <= 0 && rem.carbs <= 0 && rem.calories <= 0;
    return { isFine, isLight, dominant: maxKey, allAchieved };
  }

  /* ─────────────────────────────────────────────
     3. scoreFoods(rem, foods)
     Professional scoring algorithm:
     - Rewards foods that fill remaining macro
     - Penalises overshooting heavily
     - Rewards high-density in the deficit macro
     - Weights by relative macro importance
     Lower score = better match
  ───────────────────────────────────────────── */
  function scoreFoods(rem, foods, defaultGrams = 100) {
    const clf = classifyDeficit(rem);

    /* Dynamic weights based on dominant deficit */
    const weights = { ...MACRO_WEIGHTS };
    if (!clf.isFine && !clf.allAchieved) {
      weights[clf.dominant] = weights[clf.dominant] * 2.2; // boost dominant deficit
    }

    return foods.map(food => {
      const g = defaultGrams;
      const ratio = g / 100;
      const fp = food.protein * ratio;
      const ff = food.fat     * ratio;
      const fc = food.carbs   * ratio;
      const fCal = (food.cal || food.calories_per_100g || 0) * ratio;

      /* Base score: weighted distance from remaining */
      let score = 0;
      score += Math.abs(rem.protein - fp) * weights.protein;
      score += Math.abs(rem.fat     - ff) * weights.fat;
      score += Math.abs(rem.carbs   - fc) * weights.carbs;

      /* Overshooting penalty — quadratic for severe overshoot */
      const overshootP = Math.max(0, fp - rem.proteinRaw);
      const overshootF = Math.max(0, ff - rem.fatRaw);
      const overshootC = Math.max(0, fc - rem.carbsRaw);
      const overshootCal = Math.max(0, fCal - rem.calRaw);
      score += overshootP   * 3.5 * weights.protein;
      score += overshootF   * 3.5 * weights.fat;
      score += overshootC   * 3.5 * weights.carbs;
      score += overshootCal * 2.8 * weights.calories;

      /* Calorie ceiling — penalise if eating this exceeds daily cals */
      if (fCal > rem.calories + 50) score += (fCal - rem.calories) * 1.5;

      /* Fine-tuning mode: prefer foods with small macro values */
      if (clf.isFine) {
        score += (fp + ff + fc) * 0.8; // prefer lower-value foods
      }

      /* Light snack mode: prefer low-calorie foods */
      if (clf.isLight) {
        score += fCal * 0.6;
      }

      /* Dominant macro density bonus (lower score = more of what we need) */
      const dominantValue = { protein: fp, fat: ff, carbs: fc }[clf.dominant] || 0;
      if (dominantValue > 0) {
        score -= dominantValue * 0.5 * weights[clf.dominant];
      }

      /* Compute match percentage: inverse of normalised score */
      const maxScore = MACRO_TARGETS.protein * 3 + MACRO_TARGETS.fat * 3 + MACRO_TARGETS.carbs * 3;
      const matchPct = Math.max(1, Math.min(99, Math.round(100 - (score / maxScore) * 45)));

      /* Determine reason tag */
      let reasonKey = 'bestMatch';
      if (clf.isFine)                reasonKey = 'fineTuning';
      else if (clf.isLight)          reasonKey = 'lightSnack';
      else if (clf.dominant === 'protein') reasonKey = 'highProtein';
      else if (clf.dominant === 'fat')     reasonKey = 'highFat';
      else if (clf.dominant === 'carbs')   reasonKey = 'highCarbs';
      else                           reasonKey = 'balanced';

      return { food, score, matchPct, reasonKey, gramsUsed: g };
    });
  }

  /* ─────────────────────────────────────────────
     4. getRecommendations(n)
     Returns top-N food suggestions.
  ───────────────────────────────────────────── */
  function getRecommendations(n = 3) {
    const foods = getAllFdbFoods();
    if (!foods.length) return [];
    const rem = computeRemaining();
    const clf = classifyDeficit(rem);
    if (clf.allAchieved) return [];

    /* Filter out foods that would massively overshoot calories (>200% of remaining) */
    const filtered = foods.filter(f => {
      if (rem.calories <= 0) return false;
      const cal100 = f.cal || f.calories_per_100g || 0;
      return cal100 <= rem.calories * 2.2 + 100; // allow some flex
    });

    const candidates = filtered.length > 0 ? filtered : foods;
    const scored = scoreFoods(rem, candidates, 100);
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, n);
  }

  /* ─────────────────────────────────────────────
     5. renderDeficitRow()
  ───────────────────────────────────────────── */
  function renderDeficitRow() {
    const row = document.getElementById('smartDeficitRow');
    if (!row) return;
    const rem = computeRemaining();
    const t = State.totals;

    const pills = [
      {
        key: 'protein', label: 'بروتين',
        remaining: rem.protein,
        achieved: t.protein >= MACRO_TARGETS.protein,
        cls: 'smart-deficit-pill--protein',
        val: rem.protein > 0 ? `${Math.round(rem.protein)}g` : '✓',
      },
      {
        key: 'fat', label: 'دهون',
        remaining: rem.fat,
        achieved: t.fat >= MACRO_TARGETS.fat,
        cls: 'smart-deficit-pill--fat',
        val: rem.fat > 0 ? `${Math.round(rem.fat)}g` : '✓',
      },
      {
        key: 'carbs', label: 'كارب',
        remaining: rem.carbs,
        achieved: t.carbs >= MACRO_TARGETS.carbs,
        cls: 'smart-deficit-pill--carbs',
        val: rem.carbs > 0 ? `${Math.round(rem.carbs)}g` : '✓',
      },
      {
        key: 'cal', label: 'سعرات',
        remaining: rem.calories,
        achieved: t.calories >= TARGET_KCAL,
        cls: 'smart-deficit-pill--cals',
        val: rem.calories > 0 ? `${Math.round(rem.calories)} kcal` : '✓',
      },
    ];

    row.innerHTML = `<span class="smart-deficit-row__label">المتبقي:</span>` +
      pills.map(p => `
        <span class="smart-deficit-pill ${p.cls} ${p.achieved ? 'achieved' : ''}">
          ${p.label}: ${p.val}
        </span>`).join('');
  }

  /* ─────────────────────────────────────────────
     6. renderSuggestions()
     Main render function — updates the UI.
  ───────────────────────────────────────────── */
  function renderSuggestions() {
    const body = document.getElementById('smartSuggestionsBody');
    if (!body) return;

    renderDeficitRow();

    const foods = getAllFdbFoods();

    /* No foods in database at all */
    if (!foods.length) {
      body.innerHTML = `
        <div class="smart-empty">
          <div class="smart-empty__icon">🍽</div>
          <div class="smart-empty__title">قاعدة البيانات فارغة</div>
          <div>أضف أطعمة من "أطعمتي" لتفعيل الاقتراحات الذكية</div>
        </div>`;
      return;
    }

    const rem = computeRemaining();
    const clf = classifyDeficit(rem);

    /* All targets achieved */
    if (clf.allAchieved) {
      body.innerHTML = `
        <div class="smart-empty">
          <div class="smart-empty__icon">🎯</div>
          <div class="smart-empty__title">أهداف اليوم محققة!</div>
          <div>وصلت إلى جميع أهدافك الغذائية اليوم — عمل رائع 🌟</div>
        </div>`;
      return;
    }

    const recommendations = getRecommendations(3);

    if (!recommendations.length) {
      body.innerHTML = `
        <div class="smart-empty">
          <div class="smart-empty__icon">✅</div>
          <div class="smart-empty__title">أنت قريب جداً من هدفك</div>
          <div>تبقّى القليل جداً — حافظ على ما أنجزته اليوم</div>
        </div>`;
      return;
    }

    const CIRCUMFERENCE = 107; // svg circle circumference for r=17

    body.innerHTML = recommendations.map((rec, i) => {
      const { food, matchPct, reasonKey, gramsUsed } = rec;
      const tag = REASON_TAGS[reasonKey] || REASON_TAGS.bestMatch;
      const dashOffset = Math.round(CIRCUMFERENCE * (1 - matchPct / 100));

      const ringColor =
        matchPct >= 80 ? 'var(--carbs)' :
        matchPct >= 55 ? 'var(--gold)' :
                         'var(--protein)';

      const fp  = ((food.protein || 0) * gramsUsed / 100).toFixed(1);
      const ff  = ((food.fat     || 0) * gramsUsed / 100).toFixed(1);
      const fc  = ((food.carbs   || 0) * gramsUsed / 100).toFixed(1);
      const fCal = Math.round((food.cal || food.calories_per_100g || 0) * gramsUsed / 100);

      const foodId = food.id.replace(/'/g, "\\'");

      return `
        <div class="smart-card" id="smart-card-${i}">
          <div class="smart-card__rank">${i + 1}</div>
          <div class="smart-card__emoji">${food.emoji || '🍽'}</div>
          <div class="smart-card__info">
            <div class="smart-card__name" title="${food.nameEn || food.nameAr}">${food.nameAr || food.name}</div>
            <span class="smart-card__reason-tag" style="${tag.style};border:1px solid transparent">${tag.label}</span>
            <div class="smart-card__macros">
              <span class="smart-card__macro-pill" style="color:var(--protein)">P ${fp}g</span>
              <span class="smart-card__macro-pill" style="color:var(--fat)">F ${ff}g</span>
              <span class="smart-card__macro-pill" style="color:var(--carbs)">C ${fc}g</span>
              <span class="smart-card__macro-pill" style="color:var(--gold)">${fCal} kcal</span>
            </div>
          </div>
          <div class="smart-card__match">
            <div class="smart-card__match-ring">
              <svg viewBox="0 0 44 44">
                <circle class="smart-match-bg" cx="22" cy="22" r="17"/>
                <circle class="smart-match-fill" cx="22" cy="22" r="17"
                  style="stroke:${ringColor};stroke-dashoffset:${dashOffset}"/>
              </svg>
              <div class="smart-card__match-pct">${matchPct}%</div>
            </div>
            <span class="smart-card__match-label">match</span>
          </div>
          <div class="smart-card__actions">
            <div class="smart-card__portion-row">
              <span class="smart-card__portion-label">كمية:</span>
              <input class="smart-card__portion-input" type="number" min="1" max="9999"
                value="${gramsUsed}" id="smart-grams-${i}"
                onchange="SmartEngine._updateCardMacros(${i},'${foodId}')"
                oninput="SmartEngine._updateCardMacros(${i},'${foodId}')" />
              <span class="smart-card__portion-unit">g</span>
            </div>
            <button class="smart-card__add-btn"
              onclick="SmartEngine.addToMeal('${foodId}', ${i})">
              + أضف للوجبة
            </button>
          </div>
        </div>`;
    }).join('');
  }

  /* ─────────────────────────────────────────────
     7. _updateCardMacros — updates macro pills
     when user changes grams in a card
  ───────────────────────────────────────────── */
  function _updateCardMacros(cardIdx, foodId) {
    const gInput = document.getElementById(`smart-grams-${cardIdx}`);
    if (!gInput) return;
    const grams = Math.max(1, parseInt(gInput.value) || 100);
    const food = getAllFdbFoods().find(f => f.id === foodId);
    if (!food) return;

    const card = document.getElementById(`smart-card-${cardIdx}`);
    if (!card) return;

    const ratio = grams / 100;
    const fp  = (food.protein * ratio).toFixed(1);
    const ff  = (food.fat     * ratio).toFixed(1);
    const fc  = (food.carbs   * ratio).toFixed(1);
    const fCal = Math.round((food.cal || food.calories_per_100g || 0) * ratio);

    const pills = card.querySelectorAll('.smart-card__macro-pill');
    if (pills[0]) pills[0].textContent = `P ${fp}g`;
    if (pills[1]) pills[1].textContent = `F ${ff}g`;
    if (pills[2]) pills[2].textContent = `C ${fc}g`;
    if (pills[3]) pills[3].textContent = `${fCal} kcal`;
  }

  /* ─────────────────────────────────────────────
     8. addToMeal — adds recommended food to target meal
  ───────────────────────────────────────────── */
  function addToMeal(foodId, cardIdx) {
    const food = getAllFdbFoods().find(f => f.id === foodId);
    if (!food) { showToast('⚠️ الطعام غير موجود في قاعدة البيانات'); return; }

    const gInput = document.getElementById(`smart-grams-${cardIdx}`);
    const grams = gInput ? Math.max(1, parseInt(gInput.value) || 100) : 100;

    FoodLog.add(_targetMeal, food, grams);

    /* Flash the card */
    const card = document.getElementById(`smart-card-${cardIdx}`);
    if (card) {
      card.style.borderColor = 'var(--carbs)';
      card.style.boxShadow   = '0 0 14px rgba(61,170,114,.2)';
      setTimeout(() => {
        card.style.borderColor = '';
        card.style.boxShadow   = '';
      }, 600);
    }

    /* Spin the refresh icon */
    const btn = document.getElementById('smartRefreshBtn');
    if (btn) {
      btn.classList.add('spinning');
      setTimeout(() => btn.classList.remove('spinning'), 520);
    }
  }

  /* ─────────────────────────────────────────────
     9. setTargetMeal — updates the meal chip selection
  ───────────────────────────────────────────── */
  function setTargetMeal(meal, chipEl) {
    _targetMeal = meal;
    document.querySelectorAll('.smart-meal-chip').forEach(c => c.classList.remove('active'));
    if (chipEl) chipEl.classList.add('active');
  }

  /* ─────────────────────────────────────────────
     10. refresh — manual refresh (debounced)
  ───────────────────────────────────────────── */
  function refresh() {
    const btn = document.getElementById('smartRefreshBtn');
    if (btn) { btn.classList.add('spinning'); setTimeout(() => btn.classList.remove('spinning'), 520); }

    /* Skeleton flash */
    const body = document.getElementById('smartSuggestionsBody');
    if (body && getAllFdbFoods().length > 0) {
      body.innerHTML = `<div class="smart-skeleton">
        <div class="smart-skeleton__card"></div>
        <div class="smart-skeleton__card" style="animation-delay:.1s"></div>
        <div class="smart-skeleton__card" style="animation-delay:.2s"></div>
      </div>`;
      setTimeout(() => renderSuggestions(), 340);
    } else {
      renderSuggestions();
    }
  }

  /* ─────────────────────────────────────────────
     11. scheduledRender — debounced render
     Prevents excessive re-renders on rapid updates
  ───────────────────────────────────────────── */
  function scheduledRender() {
    clearTimeout(_renderTimer);
    _renderTimer = setTimeout(() => renderSuggestions(), 220);
  }

  /* ─────────────────────────────────────────────
     12. init — set default meal chip based on time of day
  ───────────────────────────────────────────── */
  function init() {
    const hour = new Date().getHours();
    let defaultMeal = 'breakfast';
    if (hour >= 11 && hour < 15) defaultMeal = 'lunch';
    else if (hour >= 15 && hour < 19) defaultMeal = 'snacks';
    else if (hour >= 19) defaultMeal = 'dinner';

    _targetMeal = defaultMeal;
    const chip = document.querySelector(`.smart-meal-chip[data-meal="${defaultMeal}"]`);
    if (chip) {
      document.querySelectorAll('.smart-meal-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
    }

    renderSuggestions();
  }

  /* Public API */
  return {
    refresh,
    renderSuggestions: scheduledRender,
    setTargetMeal,
    addToMeal,
    _updateCardMacros,
    init,
    computeRemaining,
    getRecommendations,
  };
})();

/* ─────────────────────────────────────────────────────────
   Hook SmartEngine into the central update pipeline.
   Every updateAll() call now also refreshes suggestions.
───────────────────────────────────────────────────────── */
(function patchUpdateAll() {
  const _origUpdateAll = window.updateAll;
  if (typeof _origUpdateAll !== 'function') {
    /* updateAll not yet in scope — defer */
    document.addEventListener('DOMContentLoaded', patchUpdateAll, { once: true });
    return;
  }
  window.updateAll = function() {
    _origUpdateAll();
    SmartEngine.renderSuggestions();
  };
})();

/* Hook into food database changes so suggestions refresh when foods are added/deleted */
(function patchFDBRefresh() {
  const _origRefreshFoodModal = window._fdbRefreshFoodModal;
  window._fdbRefreshFoodModal = function() {
    if (typeof _origRefreshFoodModal === 'function') _origRefreshFoodModal();
    SmartEngine.renderSuggestions();
  };
})();

/* Init on DOM ready */
document.addEventListener('DOMContentLoaded', () => {
  SmartEngine.init();
});

