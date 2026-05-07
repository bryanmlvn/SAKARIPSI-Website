const textarea = document.getElementById("reviews-input");
const csvInput = document.getElementById("csv-input");
const uploadBtn = document.getElementById("upload-btn");
const uploadName = document.getElementById("upload-name");
const analyzeBtn = document.getElementById("analyze-btn");
const resultsSection = document.getElementById("results");
const cardsContainer = document.getElementById("results-cards");
const summaryTime = document.getElementById("summary-time");
const pctPositive = document.getElementById("pct-positive");
const pctNeutral = document.getElementById("pct-neutral");
const pctNegative = document.getElementById("pct-negative");
const barPositive = document.getElementById("bar-positive");
const barNeutral = document.getElementById("bar-neutral");
const barNegative = document.getElementById("bar-negative");

let uploadedReviews = [];
let currentRunId = 0;
let explainControllers = [];

const getLines = () =>
  textarea.value
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const updateAnalyzeState = () => {
  const hasInput = getLines().length > 0 || csvInput.files.length > 0;
  analyzeBtn.disabled = !hasInput || analyzeBtn.classList.contains("btn--loading");
};

const setDistribution = (counts) => {
  const total = counts.positive + counts.neutral + counts.negative;
  const toPct = (value) => (total === 0 ? 0 : Math.round((value / total) * 100));
  const positivePct = toPct(counts.positive);
  const neutralPct = toPct(counts.neutral);
  const negativePct = toPct(counts.negative);

  pctPositive.textContent = `${positivePct}%`;
  pctNeutral.textContent = `${neutralPct}%`;
  pctNegative.textContent = `${negativePct}%`;

  barPositive.style.width = `${positivePct}%`;
  barNeutral.style.width = `${neutralPct}%`;
  barNegative.style.width = `${negativePct}%`;
};

const clearResults = () => {
  summaryTime.textContent = "--";
  setDistribution({ positive: 0, neutral: 0, negative: 0 });
  cardsContainer.innerHTML = "";
  resultsSection.classList.remove("is-visible");
};

const renderCards = (items) => {
  cardsContainer.innerHTML = "";
  items.forEach((item, index) => {
    const card = document.createElement("article");
    card.className = "card";
    card.style.animationDelay = `${index * 0.08}s`;
    card.dataset.cardIndex = String(index);
    card.innerHTML = `
      <div class="card__section card__section--review">
        <div class="card__section-header">
          <span class="card__label">User Review</span>
          <span class="card__time">
            BERT time: ${item.time}s | LLaMA time: <span id="llama-time-${index}">--</span>
          </span>
        </div>
        <p class="card__review">${item.review}</p>
      </div>
      <div class="card__section card__section--bert">
        <span class="card__label">BERT Result</span>
        <div class="card__row">
          <span class="pill pill--${item.className}">${item.label}</span>
          <span class="card__confidence">Confidence: ${(item.confidence * 100).toFixed(1)}%</span>
        </div>
      </div>
      <div class="card__section card__section--llama">
        <span class="card__label">Explanation</span>
        <p class="card__explanation" id="explanation-${index}">
          <span class="explanation__spinner" aria-hidden="true"></span>
          <span class="explanation__text">Generating explanation...</span>
        </p>
      </div>
    `;
    cardsContainer.appendChild(card);
  });
};

const normalizeLabel = (label) => label.toLowerCase();

const formatExplanation = (text, token) => {
  if (!token) {
    return text;
  }
  const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escapedToken}\\b`, "i");
  if (!regex.test(text)) {
    return `${text} <strong>${token}</strong>`;
  }
  return text.replace(regex, (match) => `<strong>${match}</strong>`);
};

const fetchExplanations = (items, runId) => {
  const concurrencyLimit = 2;
  let nextIndex = 0;
  let activeCount = 0;

  const launchNext = () => {
    if (runId !== currentRunId) {
      return;
    }

    while (activeCount < concurrencyLimit && nextIndex < items.length) {
      const index = nextIndex;
      const item = items[index];
      nextIndex += 1;
      activeCount += 1;

      const controller = new AbortController();
      explainControllers.push(controller);

      fetch("/explain", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          review: item.review,
          label: item.label,
        }),
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error("Explanation failed.");
          }
          return response.json();
        })
        .then((data) => {
          if (runId !== currentRunId) {
            return;
          }
          const explanationEl = document.getElementById(`explanation-${index}`);
          if (!explanationEl) {
            return;
          }
          const formatted = formatExplanation(data.explanation || "", data.emphasized_token || "");
          const llamaTimeEl = document.getElementById(`llama-time-${index}`);
          if (llamaTimeEl) {
            llamaTimeEl.textContent = `${Number(data.llama_time || 0).toFixed(2)}s`;
          }
          explanationEl.innerHTML = formatted || "Explanation unavailable.";
        })
        .catch((error) => {
          if (controller.signal.aborted || runId !== currentRunId) {
            return;
          }
          if (error && error.name === "AbortError") {
            return;
          }
          const explanationEl = document.getElementById(`explanation-${index}`);
          if (!explanationEl) {
            return;
          }
          const llamaTimeEl = document.getElementById(`llama-time-${index}`);
          if (llamaTimeEl) {
            llamaTimeEl.textContent = "--";
          }
          explanationEl.textContent = "Explanation unavailable.";
        })
        .finally(() => {
          explainControllers = explainControllers.filter((itemController) => itemController !== controller);
          activeCount -= 1;
          launchNext();
        });
    }
  };

  launchNext();
};

const showResults = (analysis, runId) => {
  summaryTime.textContent = `${analysis.total_time.toFixed(2)}s`;
  setDistribution(analysis.counts);
  renderCards(analysis.results);
  resultsSection.classList.add("is-visible");
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  fetchExplanations(analysis.results, runId);
};

uploadBtn.addEventListener("click", () => csvInput.click());

const splitCsvLine = (line) => {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === "," && !inQuotes) {
      result.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  result.push(current);
  return result.map((value) => value.trim());
};

const parseCsvReviews = (text) => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) {
    return [];
  }
  const header = splitCsvLine(lines[0]).map((value) => value.toLowerCase());
  const textIndex = header.indexOf("text");
  const startIndex = textIndex >= 0 ? 1 : 0;
  const indexToUse = textIndex >= 0 ? textIndex : 0;
  return lines.slice(startIndex).map((line) => {
    const columns = splitCsvLine(line);
    return (columns[indexToUse] || "").replace(/^"|"$/g, "").trim();
  }).filter((line) => line.length > 0);
};

csvInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  uploadName.textContent = file ? file.name : "No file selected";
  uploadedReviews = [];
  if (!file) {
    updateAnalyzeState();
    return;
  }
  const reader = new FileReader();
  reader.onload = (loadEvent) => {
    const content = String(loadEvent.target.result || "");
    uploadedReviews = parseCsvReviews(content);
    updateAnalyzeState();
  };
  reader.readAsText(file);
});

textarea.addEventListener("input", updateAnalyzeState);

analyzeBtn.addEventListener("click", () => {
  if (analyzeBtn.disabled) {
    return;
  }

  currentRunId += 1;
  explainControllers.forEach((controller) => controller.abort());
  explainControllers = [];
  clearResults();

  analyzeBtn.classList.add("btn--loading");
  analyzeBtn.disabled = true;
  analyzeBtn.querySelector(".btn__label").textContent = "Analyzing";

  const reviews = getLines();
  const payload = {
    reviews: reviews.length ? reviews : uploadedReviews,
  };

  fetch("/predict", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })
    .then((response) => {
      if (!response.ok) {
        throw new Error("Prediction failed.");
      }
      return response.json();
    })
    .then((data) => {
      const normalized = data.results.map((item) => ({
        ...item,
        className: normalizeLabel(item.label),
      }));
      const runId = currentRunId;
      showResults({
        total_time: data.total_time,
        counts: data.counts,
        results: normalized,
      }, runId);
    })
    .catch(() => {
      alert("Prediction failed. Please try again.");
    })
    .finally(() => {
      analyzeBtn.classList.remove("btn--loading");
      analyzeBtn.querySelector(".btn__label").textContent = "Analyze";
      updateAnalyzeState();
    });
});

updateAnalyzeState();
