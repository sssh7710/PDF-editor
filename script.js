(() => {
  const { PDFDocument } = PDFLib;

  const tabExtract = document.getElementById("tabExtract");
  const tabMerge = document.getElementById("tabMerge");
  const panelExtract = document.getElementById("panelExtract");
  const panelMerge = document.getElementById("panelMerge");

  const dropZone = document.getElementById("dropZone");
  const pdfInput = document.getElementById("pdfInput");
  const workspace = document.getElementById("workspace");
  const fileNameEl = document.getElementById("fileName");
  const fileInfoEl = document.getElementById("fileInfo");
  const pageGrid = document.getElementById("pageGrid");
  const rangeInput = document.getElementById("rangeInput");
  const applyRangeBtn = document.getElementById("applyRangeBtn");
  const selectAllBtn = document.getElementById("selectAllBtn");
  const clearBtn = document.getElementById("clearBtn");
  const resetBtn = document.getElementById("resetBtn");
  const extractBtn = document.getElementById("extractBtn");
  const selectionSummary = document.getElementById("selectionSummary");
  const statusMsg = document.getElementById("statusMsg");

  const mergeDropZone = document.getElementById("mergeDropZone");
  const mergeInput = document.getElementById("mergeInput");
  const mergeList = document.getElementById("mergeList");
  const mergeBtn = document.getElementById("mergeBtn");
  const mergeResetBtn = document.getElementById("mergeResetBtn");
  const mergeSummary = document.getElementById("mergeSummary");

  /** @type {Uint8Array | null} */
  let sourceBytes = null;
  let sourceName = "";
  let pageCount = 0;
  /** @type {Set<number>} */
  const selected = new Set();

  /** @type {Array<{ id: string, bytes: Uint8Array, name: string, pages: number, size: number }>} */
  let mergeFiles = [];
  let mergeIdSeq = 0;

  function setStatus(text, type = "") {
    statusMsg.textContent = text;
    statusMsg.classList.remove("is-error", "is-ok");
    if (type) statusMsg.classList.add(type);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function isPdfFile(file) {
    return (
      !file.type ||
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf")
    );
  }

  /**
   * @returns {Promise<"saved" | "downloaded" | "cancelled">}
   */
  async function savePdfBytes(bytes, suggestedName) {
    const blob = new Blob([bytes], { type: "application/pdf" });

    if (typeof window.showSaveFilePicker === "function") {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: "PDF 문서",
              accept: { "application/pdf": [".pdf"] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return "saved";
      } catch (err) {
        if (err && (err.name === "AbortError" || err.name === "NotAllowedError")) {
          return "cancelled";
        }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = suggestedName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return "downloaded";
  }

  function switchMode(mode) {
    const extractOn = mode === "extract";
    tabExtract.classList.toggle("is-active", extractOn);
    tabMerge.classList.toggle("is-active", !extractOn);
    tabExtract.setAttribute("aria-selected", extractOn ? "true" : "false");
    tabMerge.setAttribute("aria-selected", extractOn ? "false" : "true");
    panelExtract.classList.toggle("is-hidden", !extractOn);
    panelMerge.classList.toggle("is-hidden", extractOn);
    panelMerge.hidden = extractOn;
    setStatus("");
  }

  function updateSelectionUi() {
    const count = selected.size;
    if (count === 0) {
      selectionSummary.textContent = "선택된 페이지 없음";
      extractBtn.disabled = true;
    } else {
      const pages = [...selected].sort((a, b) => a - b);
      const preview =
        pages.length <= 8
          ? pages.join(", ")
          : `${pages.slice(0, 6).join(", ")} … 외 ${pages.length - 6}개`;
      selectionSummary.textContent = `${count}페이지 선택 · ${preview}`;
      extractBtn.disabled = false;
    }

    pageGrid.querySelectorAll(".page-card").forEach((btn) => {
      const page = Number(btn.dataset.page);
      btn.classList.toggle("is-selected", selected.has(page));
      btn.setAttribute("aria-pressed", selected.has(page) ? "true" : "false");
    });
  }

  function renderPageGrid() {
    pageGrid.innerHTML = "";
    const frag = document.createDocumentFragment();

    for (let page = 1; page <= pageCount; page += 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "page-card";
      btn.dataset.page = String(page);
      btn.setAttribute("role", "listitem");
      btn.setAttribute("aria-pressed", "false");
      btn.innerHTML = `
        <span class="page-card__num">${page}</span>
        <span class="page-card__label">페이지</span>
      `;
      btn.addEventListener("click", () => {
        if (selected.has(page)) selected.delete(page);
        else selected.add(page);
        updateSelectionUi();
      });
      frag.appendChild(btn);
    }

    pageGrid.appendChild(frag);
    updateSelectionUi();
  }

  function parsePageRange(text, max) {
    const pages = new Set();
    const chunks = text.split(/[,，\s]+/).filter(Boolean);

    for (const chunk of chunks) {
      const rangeMatch = chunk.match(/^(\d+)\s*[-~–—]\s*(\d+)$/);
      if (rangeMatch) {
        let start = Number(rangeMatch[1]);
        let end = Number(rangeMatch[2]);
        if (start > end) [start, end] = [end, start];
        if (start < 1 || end > max) {
          throw new Error(`범위 ${chunk}는 1~${max} 사이여야 합니다.`);
        }
        for (let i = start; i <= end; i += 1) pages.add(i);
        continue;
      }

      if (!/^\d+$/.test(chunk)) {
        throw new Error(`"${chunk}" 형식을 이해할 수 없습니다. 예: 1-3, 5`);
      }

      const page = Number(chunk);
      if (page < 1 || page > max) {
        throw new Error(`${page}페이지는 없습니다. (전체 ${max}페이지)`);
      }
      pages.add(page);
    }

    if (pages.size === 0) {
      throw new Error("추출할 페이지를 입력해 주세요.");
    }

    return pages;
  }

  async function loadPdf(file) {
    if (!file) return;

    if (!isPdfFile(file)) {
      setStatus("PDF 파일만 올릴 수 있어요.", "is-error");
      return;
    }

    setStatus("PDF를 읽는 중…");

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
      pageCount = pdf.getPageCount();

      if (pageCount === 0) {
        setStatus("페이지가 없는 PDF입니다.", "is-error");
        return;
      }

      sourceBytes = bytes;
      sourceName = file.name || "document.pdf";
      selected.clear();

      fileNameEl.textContent = sourceName;
      fileInfoEl.textContent = `전체 ${pageCount}페이지 · ${formatBytes(file.size)}`;
      rangeInput.value = "";
      renderPageGrid();

      dropZone.classList.add("is-hidden");
      workspace.classList.remove("is-hidden");
      setStatus("페이지를 선택하거나 범위를 입력한 뒤 저장하세요.", "is-ok");
    } catch (err) {
      console.error(err);
      setStatus("PDF를 열 수 없습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있어요.", "is-error");
    }
  }

  function resetExtract() {
    sourceBytes = null;
    sourceName = "";
    pageCount = 0;
    selected.clear();
    pageGrid.innerHTML = "";
    rangeInput.value = "";
    pdfInput.value = "";
    workspace.classList.add("is-hidden");
    dropZone.classList.remove("is-hidden");
    extractBtn.disabled = true;
    selectionSummary.textContent = "선택된 페이지 없음";
    setStatus("");
  }

  async function extractAndSave() {
    if (!sourceBytes || selected.size === 0) return;

    extractBtn.disabled = true;
    setStatus("선택한 페이지를 추출하는 중…");

    try {
      const sourcePdf = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
      const outPdf = await PDFDocument.create();
      const pageIndexes = [...selected]
        .sort((a, b) => a - b)
        .map((page) => page - 1);

      const copied = await outPdf.copyPages(sourcePdf, pageIndexes);
      copied.forEach((page) => outPdf.addPage(page));

      const outBytes = await outPdf.save();
      const base = sourceName.replace(/\.pdf$/i, "") || "document";
      const pagesLabel = [...selected].sort((a, b) => a - b).join("-");
      const suggestedName = `${base}_p${pagesLabel}.pdf`;

      const result = await savePdfBytes(outBytes, suggestedName);
      if (result === "cancelled") {
        setStatus("저장이 취소되었습니다.");
      } else if (result === "saved") {
        setStatus(`${selected.size}페이지를 선택한 위치에 저장했습니다.`, "is-ok");
      } else {
        setStatus(
          `${selected.size}페이지를 다운로드했습니다. (이 브라우저는 폴더 선택이 제한될 수 있어요)`,
          "is-ok"
        );
      }
    } catch (err) {
      console.error(err);
      setStatus("추출 중 오류가 발생했습니다. 다른 PDF로 다시 시도해 보세요.", "is-error");
    } finally {
      updateSelectionUi();
    }
  }

  function updateMergeUi() {
    mergeList.innerHTML = "";

    mergeFiles.forEach((file, index) => {
      const item = document.createElement("article");
      item.className = "merge-item";
      item.innerHTML = `
        <span class="merge-item__order">${index + 1}</span>
        <div class="merge-item__meta">
          <p class="merge-item__name"></p>
          <p class="merge-item__info"></p>
        </div>
        <div class="merge-item__actions">
          <button class="icon-btn" type="button" data-action="up" title="위로" aria-label="위로 이동" ${
            index === 0 ? "disabled" : ""
          }>↑</button>
          <button class="icon-btn" type="button" data-action="down" title="아래로" aria-label="아래로 이동" ${
            index === mergeFiles.length - 1 ? "disabled" : ""
          }>↓</button>
          <button class="icon-btn" type="button" data-action="remove" title="제거" aria-label="제거">×</button>
        </div>
      `;
      item.querySelector(".merge-item__name").textContent = file.name;
      item.querySelector(".merge-item__info").textContent =
        `${file.pages}페이지 · ${formatBytes(file.size)}`;

      item.querySelector('[data-action="up"]').addEventListener("click", () => {
        moveMergeFile(index, -1);
      });
      item.querySelector('[data-action="down"]').addEventListener("click", () => {
        moveMergeFile(index, 1);
      });
      item.querySelector('[data-action="remove"]').addEventListener("click", () => {
        removeMergeFile(index);
      });

      mergeList.appendChild(item);
    });

    const ready = mergeFiles.length >= 2;
    mergeBtn.disabled = !ready;

    if (mergeFiles.length === 0) {
      mergeSummary.textContent = "PDF를 2개 이상 추가해 주세요";
    } else if (mergeFiles.length === 1) {
      mergeSummary.textContent = "PDF를 1개 더 추가하면 이어붙일 수 있어요";
    } else {
      const totalPages = mergeFiles.reduce((sum, f) => sum + f.pages, 0);
      mergeSummary.textContent = `${mergeFiles.length}개 파일 · 합계 ${totalPages}페이지`;
    }
  }

  async function addMergeFiles(fileList) {
    const files = [...fileList].filter(Boolean);
    if (files.length === 0) return;

    let added = 0;
    let skipped = 0;

    setStatus("PDF를 읽는 중…");

    for (const file of files) {
      if (!isPdfFile(file)) {
        skipped += 1;
        continue;
      }

      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const pages = pdf.getPageCount();

        if (pages === 0) {
          skipped += 1;
          continue;
        }

        mergeIdSeq += 1;
        mergeFiles.push({
          id: `m${mergeIdSeq}`,
          bytes,
          name: file.name || `document_${mergeFiles.length + 1}.pdf`,
          pages,
          size: file.size,
        });
        added += 1;
      } catch (err) {
        console.error(err);
        skipped += 1;
      }
    }

    updateMergeUi();
    mergeInput.value = "";

    if (added === 0) {
      setStatus("추가할 수 있는 PDF가 없습니다.", "is-error");
    } else if (skipped > 0) {
      setStatus(`${added}개 추가 · ${skipped}개는 건너뛰었습니다.`, "is-ok");
    } else {
      setStatus(`${added}개 PDF를 목록에 추가했습니다.`, "is-ok");
    }
  }

  function moveMergeFile(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= mergeFiles.length) return;
    const temp = mergeFiles[index];
    mergeFiles[index] = mergeFiles[next];
    mergeFiles[next] = temp;
    updateMergeUi();
    setStatus("순서를 변경했습니다.", "is-ok");
  }

  function removeMergeFile(index) {
    const removed = mergeFiles.splice(index, 1)[0];
    updateMergeUi();
    setStatus(`${removed.name}을(를) 제거했습니다.`);
  }

  function resetMerge() {
    mergeFiles = [];
    mergeInput.value = "";
    updateMergeUi();
    setStatus("");
  }

  async function mergeAndSave() {
    if (mergeFiles.length < 2) return;

    mergeBtn.disabled = true;
    setStatus("PDF를 이어붙이는 중…");

    try {
      const outPdf = await PDFDocument.create();

      for (const file of mergeFiles) {
        const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true });
        const indexes = src.getPageIndices();
        const copied = await outPdf.copyPages(src, indexes);
        copied.forEach((page) => outPdf.addPage(page));
      }

      const outBytes = await outPdf.save();
      const totalPages = mergeFiles.reduce((sum, f) => sum + f.pages, 0);
      const suggestedName =
        mergeFiles.length === 2
          ? `${mergeFiles[0].name.replace(/\.pdf$/i, "")}_+_${mergeFiles[1].name.replace(/\.pdf$/i, "")}.pdf`
          : `merged_${mergeFiles.length}files_${totalPages}p.pdf`;

      const result = await savePdfBytes(outBytes, suggestedName);
      if (result === "cancelled") {
        setStatus("저장이 취소되었습니다.");
      } else if (result === "saved") {
        setStatus(
          `${mergeFiles.length}개 파일을 이어붙여 저장했습니다. (총 ${totalPages}페이지)`,
          "is-ok"
        );
      } else {
        setStatus(
          "이어붙인 PDF를 다운로드했습니다. (이 브라우저는 폴더 선택이 제한될 수 있어요)",
          "is-ok"
        );
      }
    } catch (err) {
      console.error(err);
      setStatus("이어붙이기 중 오류가 발생했습니다. 다른 파일로 다시 시도해 보세요.", "is-error");
    } finally {
      updateMergeUi();
    }
  }

  function bindDropZone(zone, onFiles) {
    zone.addEventListener("dragenter", (e) => {
      e.preventDefault();
      zone.classList.add("is-dragover");
    });
    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      zone.classList.add("is-dragover");
    });
    zone.addEventListener("dragleave", (e) => {
      if (!zone.contains(e.relatedTarget)) {
        zone.classList.remove("is-dragover");
      }
    });
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.classList.remove("is-dragover");
      const files = e.dataTransfer?.files;
      if (files?.length) onFiles(files);
    });
  }

  tabExtract.addEventListener("click", () => switchMode("extract"));
  tabMerge.addEventListener("click", () => switchMode("merge"));

  pdfInput.addEventListener("change", () => {
    const file = pdfInput.files?.[0];
    if (file) loadPdf(file);
  });

  bindDropZone(dropZone, (files) => loadPdf(files[0]));

  applyRangeBtn.addEventListener("click", () => {
    try {
      const pages = parsePageRange(rangeInput.value.trim(), pageCount);
      selected.clear();
      pages.forEach((p) => selected.add(p));
      updateSelectionUi();
      setStatus(`${pages.size}페이지를 범위로 선택했습니다.`, "is-ok");
    } catch (err) {
      setStatus(err.message || "범위 형식이 올바르지 않습니다.", "is-error");
    }
  });

  rangeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      applyRangeBtn.click();
    }
  });

  selectAllBtn.addEventListener("click", () => {
    selected.clear();
    for (let i = 1; i <= pageCount; i += 1) selected.add(i);
    updateSelectionUi();
    setStatus("모든 페이지를 선택했습니다.", "is-ok");
  });

  clearBtn.addEventListener("click", () => {
    selected.clear();
    updateSelectionUi();
    setStatus("선택을 모두 해제했습니다.");
  });

  resetBtn.addEventListener("click", resetExtract);
  extractBtn.addEventListener("click", extractAndSave);

  mergeInput.addEventListener("change", () => {
    if (mergeInput.files?.length) addMergeFiles(mergeInput.files);
  });
  bindDropZone(mergeDropZone, (files) => addMergeFiles(files));
  mergeResetBtn.addEventListener("click", resetMerge);
  mergeBtn.addEventListener("click", mergeAndSave);

  updateMergeUi();
})();
