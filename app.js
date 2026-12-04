(function () {
    'use strict';

    const CONFIG = window.LABEL_CONFIG;
    if (!CONFIG) {
        console.error('找不到 LABEL_CONFIG，請確認 config.js 已正確載入。');
        return;
    }

    const vendorData = CONFIG.vendors;
    const accessoryPriority = CONFIG.accessoryPriority;
    const dropdownOptions = CONFIG.dropdownOptions;

    // ================= DOM 參照 =================
    const vendorModal = document.getElementById('vendorModal');
    const vendorInput = document.getElementById('vendorInput');
    const vendorDropdown = document.getElementById('vendorDropdown');
    const previewVendor = document.getElementById('preview-vendor');

    const pageTitleEl = document.getElementById('pageTitle');
    const btnModeCm = document.getElementById('btnModeCm');
    const btnModeTai = document.getElementById('btnModeTai');
    const unitTagEl = document.getElementById('unitTag');
    const tagGroup2TitleEl = document.getElementById('tagGroup2Title');
    const btnAddSelect2El = document.getElementById('btnAddSelect2');
    const btnBatchApplyEl = document.getElementById('btnBatchApply');
    const btnAddEl = document.getElementById('btnAdd');

    const heightInput = document.getElementById('height');
    const widthInput = document.getElementById('width');
    const resultTai = document.getElementById('resultTai');
    const resultCm = document.getElementById('resultCm');

    const labelItem1 = document.getElementById('label-item-1');
    const labelItem2 = document.getElementById('label-item-2');
    const labelItem3 = document.getElementById('label-item-3');
    const labelWrapper2 = document.getElementById('label-wrapper-2');
    const labelWrapper3 = document.getElementById('label-wrapper-3');
    const labelTags2 = document.getElementById('label-tags-2');
    const labelTags3 = document.getElementById('label-tags-3');
    const selectContainer2 = document.getElementById('select-container-2');
    const selectContainer3 = document.getElementById('select-container-3');

    const printArea = document.getElementById('print-area');
    const batchListContainer = document.getElementById('batchListContainer');
    const batchCountTitle = document.getElementById('batch-count-title');
    const batchPrintContainer = document.getElementById('batch-print-container');
    const dropOverlay = document.getElementById('dropOverlay');

    // ================= 核心狀態 =================
    let currentMode = CONFIG.defaultMode || 'cm';
    let batchItems = [];
    let editIndex = -1;

    // 廠商搜尋狀態
    let currentHighlightIndex = -1;
    let filteredVendors = [];

    // 歷史紀錄狀態 (Undo / Redo)
    const MAX_HISTORY = 50;
    let historyStack = [];
    let historyIndex = -1;
    let isRestoringState = false;
    let historyDebounceTimer = null;
    let pendingHistoryLabel = '';
    let toastTimer = null;

    // ================= 建立共用下拉 Datalist =================
    (function initDatalist() {
        const datalist = document.createElement('datalist');
        datalist.id = 'shared-dropdown-options';
        dropdownOptions.forEach(opt => {
            const option = document.createElement('option');
            option.value = opt;
            datalist.appendChild(option);
        });
        document.body.appendChild(datalist);
    })();

    // ================= 工具函式 =================
    function escapeHtml(text) {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function getCleanText(el) {
        if (!el) return '';
        return (el.innerText || '').replace(/\r?\n/g, '').trim();
    }

    function isCmUnit(unit) {
        if (!unit) return false;
        const normalized = String(unit).trim().toLowerCase();
        return normalized === '公分' || normalized === 'cm' || normalized.includes('cm') || normalized.includes('公分');
    }

    function showToast(message) {
        let toast = document.getElementById('undo-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'undo-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.classList.add('show');

        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast.classList.remove('show');
        }, 2000);
    }

    function getSelectContainer(line) {
        return line === 3 ? selectContainer3 : selectContainer2;
    }

    function getSelectsRaw(line) {
        const container = getSelectContainer(line);
        if (!container) return [];
        return Array.from(container.querySelectorAll('input')).map(inp => inp.value);
    }

    function getSelects(line) {
        const container = getSelectContainer(line);
        if (!container) return [];
        return Array.from(container.querySelectorAll('input'))
            .map(inp => inp.value.trim())
            .filter(v => v !== '');
    }

    // ================= 模式切換邏輯 =================
    function setModeUI(mode) {
        const validMode = CONFIG.modes[mode] ? mode : CONFIG.defaultMode;
        currentMode = validMode;
        const meta = CONFIG.modes[validMode];

        document.body.classList.remove('mode-cm', 'mode-tai');
        document.body.classList.add(`mode-${validMode}`);

        if (btnModeCm) btnModeCm.classList.toggle('active', validMode === 'cm');
        if (btnModeTai) btnModeTai.classList.toggle('active', validMode === 'tai');

        if (pageTitleEl) pageTitleEl.textContent = `${meta.label} 標籤`;
        if (unitTagEl) unitTagEl.textContent = meta.unitTag;
        if (tagGroup2TitleEl) tagGroup2TitleEl.textContent = validMode === 'cm' ? '附件快速選項' : '細項二 快速選項';
        if (btnAddSelect2El) btnAddSelect2El.textContent = validMode === 'cm' ? '+ 增加附件' : '+ 增加';
        if (btnBatchApplyEl) btnBatchApplyEl.textContent = meta.applyButtonText;

        document.title = `${meta.label} 標籤 | ${CONFIG.appName}`;
    }

    function switchMode(newMode) {
        if (!CONFIG.modes[newMode] || newMode === currentMode) return;

        flushPendingHistory();
        const prevMode = currentMode;
        isRestoringState = true;

        // 切換模式時一律清空高/寬輸入框與換算結果，避免不同單位數字誤用（不影響右側已儲存的批次清單）
        if (heightInput) heightInput.value = '';
        if (widthInput) widthInput.value = '';
        if (resultTai) resultTai.value = '';
        if (resultCm) resultCm.value = '';

        // 清除預覽標籤上的舊單位尺寸數字
        clearLabelDimension(labelItem1, false);

        if (prevMode === 'cm' && newMode === 'tai') {
            clearLabelDimension(labelItem3, true);
        } else if (prevMode === 'tai' && newMode === 'cm') {
            if (selectContainer3) selectContainer3.innerHTML = '';
            if (labelTags3) labelTags3.textContent = '';
            if (labelItem3) labelItem3.innerText = '';
        }

        setModeUI(newMode);

        updatePreviewScale();
        autoFitAll();

        isRestoringState = false;
        saveHistory(`切換為 ${CONFIG.modes[newMode].label} 模式`);
        showToast(`已切換為 ${CONFIG.modes[newMode].label} 模式`);
    }

    // ================= 備註解析與智慧排序 =================
    function parseAndSortRemarks(rawText, mode) {
        const emptyResult = { midSelects: [], midText: '', botSelects: [], botText: '' };
        if (!rawText) return emptyResult;

        // 1. 自動校正與防呆（處理 AI 可能插入的多餘空格或箭頭符號）
        const standardizedText = String(rawText)
            .replace(/\+?\s*鎖\s*洞\s*[↓下]/g, '+鎖洞▼')
            .replace(/\+?\s*鎖\s*洞\s*[↑上]/g, '+鎖洞▲')
            .replace(/(\+鎖洞[▲▼])\s+(?=\d)/g, '$1')
            .replace(/(\d)\s+(cm|公分)/gi, '$1$2')
            .replace(/(內左|內右|外左|外右)/g, ' $1 ');

        // 2. 換行轉空格
        const cleanRaw = standardizedText.replace(/[\r\n]+/g, ' ');

        // 3. 複合詞保護
        const protectedText = cleanRaw
            .replace(/鎖\+強/g, '鎖_PLUS_強')
            .replace(/左右\+1支/g, '左右_PLUS_1支')
            .replace(/四邊\+1支/g, '四邊_PLUS_1支')
            .replace(/四\+1支/g, '四_PLUS_1支');

        // 4. 將其餘 '+' 前面統一補空格再分割
        const formattedText = protectedText.replace(/\+/g, ' +');
        let rawItems = formattedText.split(/[\s\/,]+/).filter(Boolean);

        // 5. 還原複合詞的 '+'
        rawItems = rawItems.map(item => item.replace(/_PLUS_/g, '+'));

        // 6. 白名單智慧過濾
        const validItems = rawItems.filter(item => {
            const baseKey = item.replace(/[\d.]+(cm|公分)?$/i, '');
            if (Object.prototype.hasOwnProperty.call(accessoryPriority, baseKey)) return true;
            if (dropdownOptions.includes(baseKey)) return true;
            if (/^\+?鎖洞[▲▼][\d.]+(cm|公分)?$/i.test(item)) return true;
            return false;
        });

        if (validItems.length === 0) return emptyResult;

        const getPriority = (item) => {
            const key = item.replace(/[\d.]+(cm|公分)?$/i, '');
            if (Object.prototype.hasOwnProperty.call(accessoryPriority, key)) {
                return accessoryPriority[key];
            }
            return /^\+?鎖洞[▲▼]/.test(item) ? 20 : 99;
        };

        // 7. 依優先順序排序並去重
        validItems.sort((a, b) => getPriority(a) - getPriority(b));
        const uniqueItems = [...new Set(validItems)];

        const splitToSelectAndText = (list) => {
            const selects = [];
            const texts = [];
            list.forEach(item => {
                const baseKey = item.replace(/[\d.]+(cm|公分)?$/i, '');
                if (dropdownOptions.includes(baseKey)) {
                    selects.push(item);
                } else {
                    texts.push(item);
                }
            });
            return { selects, text: texts.join('.') };
        };

        // CM 模式：全部集中放在第 2 行
        if (mode === 'cm') {
            const mid = splitToSelectAndText(uniqueItems);
            return {
                midSelects: mid.selects,
                midText: mid.text,
                botSelects: [],
                botText: ''
            };
        }

        // 台尺模式：以權重 20 為分界並自動平衡第 2、3 行
        let itemsTop = uniqueItems.filter(item => getPriority(item) < 20);
        let itemsBot = uniqueItems.filter(item => getPriority(item) >= 20);

        if (itemsTop.length > 1 && itemsBot.length === 0) {
            const half = Math.ceil(itemsTop.length / 2);
            itemsBot = itemsTop.slice(half);
            itemsTop = itemsTop.slice(0, half);
        } else if (itemsBot.length > 1 && itemsTop.length === 0) {
            const half = Math.ceil(itemsBot.length / 2);
            itemsTop = itemsBot.slice(0, half);
            itemsBot = itemsBot.slice(half);
        }

        const mid = splitToSelectAndText(itemsTop);
        const bot = splitToSelectAndText(itemsBot);

        return {
            midSelects: mid.selects,
            midText: mid.text,
            botSelects: bot.selects,
            botText: bot.text
        };
    }

    // ================= 廠商搜尋彈窗 =================
    function openVendorModal() {
        if (!vendorModal) return;
        vendorModal.style.display = 'flex';
        let currentName = previewVendor.innerText.trim();
        if (currentName === '廠商名稱') currentName = '';
        vendorInput.value = currentName;
        vendorDropdown.style.display = 'none';

        setTimeout(() => {
            vendorInput.focus();
            vendorInput.select();
        }, 80);
    }

    function closeVendorModal(e) {
        if (!vendorModal) return;
        if (e && e.target !== vendorModal) return;
        vendorModal.style.display = 'none';
    }

    function applyVendor() {
        if (!vendorInput || !previewVendor) return;
        flushPendingHistory();
        const val = vendorInput.value.trim();
        previewVendor.innerText = val || '廠商名稱';
        autoFitLeft(previewVendor);
        vendorModal.style.display = 'none';
        saveHistory('修改廠商名稱');
    }

    function renderVendorDropdown() {
        if (!vendorDropdown) return;
        if (filteredVendors.length === 0) {
            vendorDropdown.style.display = 'none';
            return;
        }

        vendorDropdown.innerHTML = '';
        filteredVendors.forEach((v, index) => {
            const li = document.createElement('li');
            li.innerHTML = `<span>${escapeHtml(v.name)}</span> <span class="vendor-id">${escapeHtml(v.id)}</span>`;
            li.onclick = () => {
                vendorInput.value = v.name;
                applyVendor();
            };
            li.onmouseenter = () => {
                currentHighlightIndex = index;
                updateVendorHighlight();
            };
            vendorDropdown.appendChild(li);
        });
        vendorDropdown.style.display = 'block';
    }

    function updateVendorHighlight() {
        if (!vendorDropdown) return;
        const items = vendorDropdown.querySelectorAll('li');
        items.forEach((item, index) => {
            if (index === currentHighlightIndex) {
                item.classList.add('active');
                item.scrollIntoView({ block: 'nearest' });
            } else {
                item.classList.remove('active');
            }
        });
    }

    if (vendorInput && vendorDropdown) {
        vendorInput.addEventListener('input', function () {
            const query = this.value.trim().toLowerCase();
            currentHighlightIndex = -1;
            if (!query) {
                vendorDropdown.style.display = 'none';
                return;
            }
            filteredVendors = vendorData.filter(v =>
                v.id.toLowerCase().includes(query) || v.name.toLowerCase().includes(query)
            );
            renderVendorDropdown();
        });

        vendorInput.addEventListener('keydown', function (e) {
            const items = vendorDropdown.querySelectorAll('li');
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (vendorDropdown.style.display === 'block' && currentHighlightIndex < items.length - 1) {
                    currentHighlightIndex++;
                    updateVendorHighlight();
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (vendorDropdown.style.display === 'block' && currentHighlightIndex > 0) {
                    currentHighlightIndex--;
                    updateVendorHighlight();
                }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (vendorDropdown.style.display === 'block' && currentHighlightIndex >= 0) {
                    vendorInput.value = filteredVendors[currentHighlightIndex].name;
                    vendorDropdown.style.display = 'none';
                    currentHighlightIndex = -1;
                } else {
                    applyVendor();
                }
            } else if (e.key === 'Escape') {
                closeVendorModal();
            }
        });
    }

    // ================= 歷史紀錄 (Undo / Redo) =================
    function captureState() {
        return {
            mode: currentMode,
            batchItems: JSON.parse(JSON.stringify(batchItems)),
            editIndex: editIndex,
            height: heightInput ? heightInput.value : '',
            width: widthInput ? widthInput.value : '',
            resultTai: resultTai ? resultTai.value : '',
            resultCm: resultCm ? resultCm.value : '',
            vendor: previewVendor ? previewVendor.innerText : '廠商名稱',
            line1: labelItem1 ? labelItem1.innerText : '',
            line2Text: labelItem2 ? labelItem2.innerText : '',
            line2Selects: getSelectsRaw(2),
            line3Text: labelItem3 ? labelItem3.innerText : '',
            line3Selects: getSelectsRaw(3)
        };
    }

    function isSameState(stateA, stateB) {
        return JSON.stringify(stateA) === JSON.stringify(stateB);
    }

    function initHistory() {
        if (historyDebounceTimer) {
            clearTimeout(historyDebounceTimer);
            historyDebounceTimer = null;
        }
        historyStack = [{ state: captureState(), label: '初始狀態' }];
        historyIndex = 0;
        updateHistoryButtons();
    }

    function saveHistory(label = '變更') {
        if (isRestoringState) return;
        if (historyDebounceTimer) {
            clearTimeout(historyDebounceTimer);
            historyDebounceTimer = null;
        }

        const current = captureState();
        if (historyIndex >= 0 && isSameState(historyStack[historyIndex].state, current)) {
            return;
        }

        if (historyIndex < historyStack.length - 1) {
            historyStack = historyStack.slice(0, historyIndex + 1);
        }

        historyStack.push({ state: current, label });
        if (historyStack.length > MAX_HISTORY) {
            historyStack.shift();
        }
        historyIndex = historyStack.length - 1;
        updateHistoryButtons();
    }

    function scheduleHistorySave(label = '修改內容') {
        if (isRestoringState) return;
        pendingHistoryLabel = label;
        if (historyDebounceTimer) clearTimeout(historyDebounceTimer);
        historyDebounceTimer = setTimeout(() => {
            historyDebounceTimer = null;
            saveHistory(pendingHistoryLabel);
        }, 500);
    }

    function flushPendingHistory() {
        if (historyDebounceTimer) {
            clearTimeout(historyDebounceTimer);
            historyDebounceTimer = null;
            saveHistory(pendingHistoryLabel || '修改內容');
        }
    }

    function updateHistoryButtons() {
        const btnUndo = document.getElementById('btnUndo');
        const btnRedo = document.getElementById('btnRedo');
        if (btnUndo) btnUndo.disabled = historyIndex <= 0;
        if (btnRedo) btnRedo.disabled = historyIndex >= historyStack.length - 1;
    }

    function updateAddButtonState() {
        if (!btnAddEl) return;
        if (editIndex !== -1) {
            btnAddEl.textContent = '儲存修改';
            btnAddEl.classList.add('editing-mode');
        } else {
            btnAddEl.textContent = '加入批次清單';
            btnAddEl.classList.remove('editing-mode');
        }
    }

    function populateSelects(lineNumber, values) {
        const container = getSelectContainer(lineNumber);
        if (!container) return;
        container.innerHTML = '';
        (values || []).forEach(val => {
            addSelect(lineNumber);
            const inputs = container.querySelectorAll('input');
            if (inputs.length > 0) inputs[inputs.length - 1].value = val;
        });
        updateLabelFromSelects(lineNumber);
    }

    function applyState(snapshot) {
        isRestoringState = true;

        setModeUI(snapshot.mode || CONFIG.defaultMode);

        batchItems = JSON.parse(JSON.stringify(snapshot.batchItems || []));
        editIndex = snapshot.editIndex;
        updateAddButtonState();

        if (heightInput) heightInput.value = snapshot.height || '';
        if (widthInput) widthInput.value = snapshot.width || '';
        if (resultTai) resultTai.value = snapshot.resultTai || '';
        if (resultCm) resultCm.value = snapshot.resultCm || '';

        if (previewVendor) previewVendor.innerText = snapshot.vendor || '廠商名稱';
        if (labelItem1) labelItem1.innerText = snapshot.line1 || '';
        if (labelItem2) labelItem2.innerText = snapshot.line2Text || '';
        if (labelItem3) labelItem3.innerText = snapshot.line3Text || '';

        populateSelects(2, snapshot.line2Selects);
        populateSelects(3, snapshot.line3Selects);

        updatePreviewScale();
        autoFitAll();
        updateBatchUI();

        isRestoringState = false;
        updateHistoryButtons();
    }

    function undo() {
        flushPendingHistory();
        if (historyIndex <= 0) {
            showToast('已經是最初狀態，沒有上一步');
            return;
        }
        const undoneLabel = historyStack[historyIndex].label;
        historyIndex--;
        applyState(historyStack[historyIndex].state);
        showToast(`↶ 已復原：${undoneLabel}`);
    }

    function redo() {
        if (historyIndex >= historyStack.length - 1) {
            showToast('已經是最新狀態');
            return;
        }
        historyIndex++;
        const redoneLabel = historyStack[historyIndex].label;
        applyState(historyStack[historyIndex].state);
        showToast(`↷ 已重做：${redoneLabel}`);
    }

    document.addEventListener('keydown', (e) => {
        if (vendorModal && vendorModal.style.display === 'flex') return;
        if (e.isComposing) return;

        const isModifier = e.ctrlKey || e.metaKey;
        if (!isModifier || e.altKey) return;

        const key = (e.key || '').toLowerCase();
        const isZ = key === 'z' || e.code === 'KeyZ';
        const isY = key === 'y' || e.code === 'KeyY';

        if (isZ && !e.shiftKey) {
            e.preventDefault();
            undo();
        } else if (isY || (isZ && e.shiftKey)) {
            e.preventDefault();
            redo();
        }
    });

    // ================= 標籤縮放與文字編輯 =================
    function resetEditMode() {
        editIndex = -1;
        updateAddButtonState();
    }

    function selectAllText(el) {
        if (!el || el.dataset.isSelected === 'true') return;
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
        el.dataset.isSelected = 'true';
        el.addEventListener('blur', function onBlur() {
            el.dataset.isSelected = 'false';
            el.removeEventListener('blur', onBlur);
        });
    }

    function autoFit(el, defaultSize = 22) {
        if (!el) return '';
        let currentSize = defaultSize;
        el.style.fontSize = currentSize + 'px';
        while (
            (Math.ceil(el.scrollHeight) > Math.floor(el.clientHeight) + 1) ||
            (Math.ceil(el.scrollWidth) > Math.floor(el.clientWidth) + 1)
        ) {
            if (currentSize <= 6) break;
            currentSize -= 0.5;
            el.style.fontSize = currentSize + 'px';
        }
        return el.style.fontSize;
    }

    function autoFitLeft(el) { return autoFit(el, 40); }
    function autoFitRight(el) { return autoFit(el, 22); }

    function autoFitAll() {
        autoFitLeft(previewVendor);
        autoFitRight(labelItem1);
        autoFitRight(labelWrapper2);
        autoFitRight(labelWrapper3);
    }

    function handleManualEdit(el) {
        autoFitRight(el);
        scheduleHistorySave('編輯標籤文字');
    }

    function focusEditable(line) {
        const el = document.getElementById(`label-item-${line}`);
        if (el) el.focus();
    }

    // ================= 尺寸計算與複製 =================
    function calculateTai(val) {
        const v = val * 3.3;
        const intV = Math.floor(v);
        const cond1 = Math.floor(v + 0.6) === intV + 1;
        const cond2 = Math.floor(v + 0.3) === intV + 1;
        if (cond1 && !cond2) return intV + 0.5;
        if (cond1 && cond2) return intV + 1;
        return intV;
    }

    function updateLabelKeepText(labelEl, newDim, isCm) {
        if (!labelEl) return;
        const currentText = (labelEl.innerText || '').replace(/\r?\n/g, '');
        const regex = isCm ? /^[\d.]+\s*\*\s*[\d.]+\s*cm/i : /^[\d.]+\s*\*\s*[\d.]+/;
        if (currentText.trim() === '') {
            labelEl.innerText = newDim;
        } else if (regex.test(currentText)) {
            labelEl.innerText = currentText.replace(regex, newDim);
        } else {
            labelEl.innerText = `${newDim} ${currentText}`;
        }
    }

    function clearLabelDimension(labelEl, isCm) {
        if (!labelEl) return;
        const currentText = (labelEl.innerText || '').replace(/\r?\n/g, '');
        const regex = isCm ? /^[\d.]+\s*\*\s*[\d.]+\s*cm\s*/i : /^[\d.]+\s*\*\s*[\d.]+\s*/;
        labelEl.innerText = currentText.replace(regex, '');
    }

    function updateCalculations(silent = false) {
        if (!heightInput || !widthInput) return;

        if (currentMode === 'cm') {
            const hVal = parseFloat(heightInput.value);
            const wVal = parseFloat(widthInput.value);

            if (!isNaN(hVal) && !isNaN(wVal) && hVal > 0 && wVal > 0) {
                const taiStr = `${calculateTai(hVal)}*${calculateTai(wVal)}`;
                const cmStr = `${hVal}*${wVal}cm`;

                if (resultTai) resultTai.value = taiStr;
                if (resultCm) resultCm.value = cmStr;

                updateLabelKeepText(labelItem1, taiStr, false);
                updateLabelKeepText(labelItem3, cmStr, true);
            } else {
                if (resultTai) resultTai.value = '';
                if (resultCm) resultCm.value = '';

                clearLabelDimension(labelItem1, false);
                clearLabelDimension(labelItem3, true);
            }
            autoFitRight(labelItem1);
            autoFitRight(labelWrapper3);
        } else {
            const hStr = heightInput.value.trim();
            const wStr = widthInput.value.trim();

            if (hStr !== '' && wStr !== '') {
                const dimStr = `${hStr}*${wStr}`;
                updateLabelKeepText(labelItem1, dimStr, false);
            } else {
                clearLabelDimension(labelItem1, false);
            }
            autoFitRight(labelItem1);
        }

        if (!silent) {
            scheduleHistorySave('修改尺寸');
        }
    }

    function copyResult(elementId) {
        const targetInput = document.getElementById(elementId);
        if (!targetInput || !targetInput.value) return;

        const onCopied = () => {
            clearSizeInputs();
            showToast(`已複製：${targetInput.value}`);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(targetInput.value)
                .then(onCopied)
                .catch(() => fallbackCopy(targetInput, onCopied));
        } else {
            fallbackCopy(targetInput, onCopied);
        }
    }

    function fallbackCopy(targetInput, onCopied) {
        targetInput.select();
        document.execCommand('copy');
        if (onCopied) onCopied();
    }

    function clearSizeInputs() {
        if (heightInput) {
            heightInput.value = '';
            heightInput.focus();
        }
        if (widthInput) widthInput.value = '';
    }

    function resetForm() {
        flushPendingHistory();
        if (heightInput) heightInput.value = '';
        if (widthInput) widthInput.value = '';
        if (resultTai) resultTai.value = '';
        if (resultCm) resultCm.value = '';

        if (labelItem1) labelItem1.innerText = '';
        if (labelItem2) labelItem2.innerText = '';
        if (labelTags2) labelTags2.textContent = '';
        if (selectContainer2) selectContainer2.innerHTML = '';

        if (labelItem3) labelItem3.innerText = '';
        if (labelTags3) labelTags3.textContent = '';
        if (selectContainer3) selectContainer3.innerHTML = '';

        autoFitAll();
        resetEditMode();
        updateBatchUI();
        saveHistory('清除重設');

        if (heightInput) heightInput.focus();
    }

    // ================= 附件下拉與拖曳排序 =================
    function addSelect(lineNumber) {
        const container = getSelectContainer(lineNumber);
        if (!container) return;
        if (!isRestoringState) flushPendingHistory();

        const wrapper = document.createElement('div');
        wrapper.className = 'select-wrapper';
        wrapper.draggable = true;
        wrapper.id = 'select-wrapper-' + Date.now() + '-' + Math.floor(Math.random() * 10000);

        const input = document.createElement('input');
        input.type = 'text';
        input.setAttribute('list', 'shared-dropdown-options');
        input.placeholder = '選擇或輸入';
        input.className = 'custom-select-input';

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.textContent = '✕';
        delBtn.className = 'btn-del-select';
        delBtn.onclick = function () {
            flushPendingHistory();
            const currentContainer = this.closest('[id^="select-container-"]');
            const currentLine = parseInt(currentContainer.id.split('-').pop(), 10);
            wrapper.remove();
            updateLabelFromSelects(currentLine);
            saveHistory('刪除選項');
        };

        input.oninput = function () {
            const currentContainer = this.closest('[id^="select-container-"]');
            const currentLine = parseInt(currentContainer.id.split('-').pop(), 10);
            updateLabelFromSelects(currentLine);
            scheduleHistorySave('修改選項');
        };

        wrapper.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('application/x-label-tag', wrapper.id);
            e.dataTransfer.setData('text/plain', wrapper.id);
            e.dataTransfer.effectAllowed = 'move';
            wrapper.classList.add('dragging');
        });

        wrapper.addEventListener('dragend', () => {
            wrapper.classList.remove('dragging');
        });

        wrapper.appendChild(input);
        wrapper.appendChild(delBtn);
        container.appendChild(wrapper);

        if (!isRestoringState) saveHistory('新增選項欄位');
    }

    function getDragAfterElementHorizontal(container, x) {
        const elements = [...container.querySelectorAll('.select-wrapper:not(.dragging)')];
        return elements.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = x - (box.left + box.width / 2);
            if (offset < 0 && offset > closest.offset) {
                return { offset, element: child };
            }
            return closest;
        }, { offset: Number.NEGATIVE_INFINITY }).element;
    }

    function getDragAfterElementVertical(container, y) {
        const elements = [...container.querySelectorAll('.select-wrapper:not(.dragging)')];
        return elements.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2;
            if (offset < 0 && offset > closest.offset) {
                return { offset, element: child };
            }
            return closest;
        }, { offset: Number.NEGATIVE_INFINITY }).element;
    }

    function setupDragAndDropForContainer(lineNumber) {
        const container = getSelectContainer(lineNumber);
        if (!container) return;

        container.addEventListener('dragover', (e) => {
            if (isExternalFileDrag(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            container.classList.add('drag-over');
        });

        container.addEventListener('dragleave', () => {
            container.classList.remove('drag-over');
        });

        container.addEventListener('drop', (e) => {
            if (isExternalFileDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
            container.classList.remove('drag-over');

            const draggedId = e.dataTransfer.getData('application/x-label-tag') || e.dataTransfer.getData('text/plain');
            const draggedElement = document.getElementById(draggedId);
            if (!draggedElement || !draggedElement.classList.contains('select-wrapper')) return;

            flushPendingHistory();
            const sourceContainer = draggedElement.parentElement;
            const sourceLine = parseInt(sourceContainer.id.split('-').pop(), 10);

            const afterElement = currentMode === 'cm'
                ? getDragAfterElementHorizontal(container, e.clientX)
                : getDragAfterElementVertical(container, e.clientY);

            if (afterElement == null) {
                container.appendChild(draggedElement);
            } else {
                container.insertBefore(draggedElement, afterElement);
            }

            if (sourceContainer !== container) {
                updateLabelFromSelects(sourceLine);
            }
            updateLabelFromSelects(lineNumber);
            saveHistory('調整選項順序');
        });
    }

    setupDragAndDropForContainer(2);
    setupDragAndDropForContainer(3);

    function updateLabelFromSelects(line) {
        const values = getSelects(line);
        const tagsEl = line === 3 ? labelTags3 : labelTags2;
        const wrapperEl = line === 3 ? labelWrapper3 : labelWrapper2;

        if (tagsEl) {
            tagsEl.textContent = values.length > 0 ? (' ' + values.join('.')) : '';
        }
        if (wrapperEl) {
            autoFitRight(wrapperEl);
        }
    }

    // ================= 批次清單管理 =================
    function addToBatch() {
        const vendor = getCleanText(previewVendor);
        const line1 = getCleanText(labelItem1);
        const line2 = getCleanText(labelWrapper2);
        const line3 = getCleanText(labelWrapper3);

        if (currentMode === 'cm' && !line1 && !line3) {
            alert('請先輸入有效的高與寬！');
            return;
        }
        if (currentMode === 'tai' && !line1 && !line2 && !line3) {
            alert('請先輸入標籤內容！');
            return;
        }

        if (!isRestoringState) flushPendingHistory();

        const newItem = {
            mode: currentMode,
            vendor: vendor || '廠商名稱',
            line1: line1,
            line2: line2,
            line3: line3,
            line2Text: getCleanText(labelItem2),
            line2Selects: getSelects(2),
            line3Text: getCleanText(labelItem3),
            line3Selects: currentMode === 'tai' ? getSelects(3) : [],
            vendorFs: autoFitLeft(previewVendor),
            line1Fs: autoFitRight(labelItem1),
            line2Fs: autoFitRight(labelWrapper2),
            line3Fs: autoFitRight(labelWrapper3),
            selected: false
        };

        const wasEditing = editIndex !== -1;
        if (wasEditing) {
            batchItems[editIndex] = newItem;
            resetEditMode();
        } else {
            batchItems.push(newItem);
        }

        updateBatchUI();
        if (!isRestoringState) {
            saveHistory(wasEditing ? '儲存標籤修改' : '加入批次清單');
            if (heightInput) heightInput.select();
        }
    }

    function editBatchItem(index) {
        if (index < 0 || index >= batchItems.length) return;
        flushPendingHistory();
        isRestoringState = true;

        const item = batchItems[index];
        const targetMode = item.mode && CONFIG.modes[item.mode] ? item.mode : 'cm';
        editIndex = index;

        setModeUI(targetMode);

        if (previewVendor) previewVendor.innerText = item.vendor || '廠商名稱';
        if (labelItem1) labelItem1.innerText = item.line1 || '';

        if (labelItem2) {
            labelItem2.innerText = item.line2Text !== undefined ? item.line2Text : (item.line2 || '');
        }
        populateSelects(2, item.line2Selects || []);

        if (targetMode === 'tai') {
            if (labelItem3) {
                labelItem3.innerText = item.line3Text !== undefined ? item.line3Text : (item.line3 || '');
            }
            populateSelects(3, item.line3Selects || []);
        } else {
            if (labelItem3) {
                labelItem3.innerText = item.line3Text !== undefined ? item.line3Text : (item.line3 || '');
            }
            if (selectContainer3) selectContainer3.innerHTML = '';
            if (labelTags3) labelTags3.textContent = '';
        }

        if (heightInput) heightInput.value = '';
        if (widthInput) widthInput.value = '';
        if (resultTai) resultTai.value = '';
        if (resultCm) resultCm.value = '';

        updateAddButtonState();
        updatePreviewScale();
        autoFitAll();
        updateBatchUI();

        isRestoringState = false;
        saveHistory(`載入編輯 #${index + 1}`);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function updateBatchUI() {
        if (batchCountTitle) {
            batchCountTitle.textContent = `待列印清單 (${batchItems.length} 張)`;
        }
        if (!batchListContainer) return;

        const batchControls = document.getElementById('batch-controls');
        if (batchControls) {
            batchControls.style.display = batchItems.length > 0 ? 'flex' : 'none';
        }

        batchListContainer.innerHTML = '';
        batchItems.forEach((item, index) => {
            const div = document.createElement('div');
            div.className = index === editIndex ? 'batch-item editing' : 'batch-item';

            const itemMode = item.mode && CONFIG.modes[item.mode] ? item.mode : 'cm';
            const badgeLabel = CONFIG.modes[itemMode].shortLabel;
            const badgeClass = itemMode === 'cm' ? 'mode-badge-cm' : 'mode-badge-tai';

            const parts = [item.line1, item.line2, item.line3]
                .filter(text => text && String(text).trim() !== '')
                .map(text => escapeHtml(text))
                .join(' / ');

            const isChecked = item.selected ? 'checked' : '';

            div.innerHTML = `
                <div class="batch-item-left">
                    <input type="checkbox" class="batch-checkbox" ${isChecked} onchange="toggleItemSelection(${index}, this)">
                    <span class="batch-item-text">
                        #${index + 1}
                        <span class="mode-badge ${badgeClass}">${escapeHtml(badgeLabel)}</span>
                        [${escapeHtml(item.vendor)}]
                        ${parts}
                    </span>
                </div>
                <div class="batch-item-actions">
                    <button type="button" class="btn-edit" onclick="editBatchItem(${index})" title="載入左側預覽區編輯">編輯</button>
                    <button type="button" class="btn-remove" onclick="removeBatchItem(${index})" title="刪除這張">✕</button>
                </div>
            `;
            batchListContainer.appendChild(div);
        });

        updateSelectAllStatus();
    }

    function toggleSelectAll(checkbox) {
        batchItems.forEach(item => { item.selected = checkbox.checked; });
        updateBatchUI();
    }

    function toggleItemSelection(index, checkbox) {
        if (batchItems[index]) {
            batchItems[index].selected = checkbox.checked;
        }
        updateSelectAllStatus();
    }

    function updateSelectAllStatus() {
        const selectAllCb = document.getElementById('selectAllCheckbox');
        if (!selectAllCb) return;
        selectAllCb.checked = batchItems.length > 0 && batchItems.every(item => item.selected);
    }

    function applyToSelected() {
        const selectedItems = batchItems.filter(item => item.selected);
        if (selectedItems.length === 0) {
            alert('請先勾選清單中要修改的標籤！');
            return;
        }

        flushPendingHistory();

        const newVendor = getCleanText(previewVendor) || '廠商名稱';
        const newVendorFs = autoFitLeft(previewVendor);

        const newLine2 = getCleanText(labelWrapper2);
        const newLine2Fs = autoFitRight(labelWrapper2);
        const newLine2Text = getCleanText(labelItem2);
        const newLine2Selects = getSelects(2);

        const newLine3 = getCleanText(labelWrapper3);
        const newLine3Fs = autoFitRight(labelWrapper3);
        const newLine3Text = getCleanText(labelItem3);
        const newLine3Selects = getSelects(3);

        const currentL1 = getCleanText(labelItem1);
        const taiRegex = /^[\d.]+\s*\*\s*[\d.]+\s*/;
        const cmRegex = /^[\d.]+\s*\*\s*[\d.]+\s*cm\s*/i;

        const attachL1 = currentL1.replace(taiRegex, '').trim();
        const attachL3Cm = newLine3.replace(cmRegex, '').trim();

        let skippedCrossModeLine3 = 0;

        batchItems.forEach(item => {
            if (!item.selected) return;

            const itemMode = item.mode || 'cm';

            item.vendor = newVendor;
            item.vendorFs = newVendorFs;

            item.line2 = newLine2;
            item.line2Fs = newLine2Fs;
            item.line2Text = newLine2Text;
            item.line2Selects = [...newLine2Selects];

            const origDimL1Match = (item.line1 || '').match(taiRegex);
            const origDimL1 = origDimL1Match ? origDimL1Match[0].trim() : '';
            item.line1 = attachL1 ? `${origDimL1} ${attachL1}`.trim() : origDimL1;

            // 第 3 行僅套用至相同模式的標籤，避免誤蓋公分尺寸或台尺備註
            if (currentMode === 'cm' && itemMode === 'cm') {
                const origDimL3Match = (item.line3 || '').match(cmRegex);
                const origDimL3 = origDimL3Match ? origDimL3Match[0].trim() : '';
                const updatedL3 = attachL3Cm ? `${origDimL3} ${attachL3Cm}`.trim() : origDimL3;
                item.line3 = updatedL3;
                item.line3Text = updatedL3;
            } else if (currentMode === 'tai' && itemMode === 'tai') {
                item.line3 = newLine3;
                item.line3Fs = newLine3Fs;
                item.line3Text = newLine3Text;
                item.line3Selects = [...newLine3Selects];
            } else {
                skippedCrossModeLine3++;
            }

            item.selected = false;
        });

        updateBatchUI();
        saveHistory(`批次套用至 ${selectedItems.length} 張標籤`);

        if (skippedCrossModeLine3 > 0) {
            showToast(`已套用 ${selectedItems.length} 張（其中 ${skippedCrossModeLine3} 張不同模式已保留原第 3 行）`);
        } else {
            showToast(`已套用至 ${selectedItems.length} 張標籤`);
        }
    }

    function removeBatchItem(index) {
        if (index < 0 || index >= batchItems.length) return;
        flushPendingHistory();
        batchItems.splice(index, 1);

        if (editIndex === index) {
            resetEditMode();
        } else if (editIndex > index) {
            editIndex--;
        }

        updateBatchUI();
        saveHistory(`刪除標籤 #${index + 1}`);
    }

    function clearBatch() {
        if (batchItems.length === 0) return;
        flushPendingHistory();
        batchItems = [];
        resetEditMode();
        updateBatchUI();
        saveHistory('清空全部清單');
    }

    // ================= 列印引擎 =================
    function createPrintPage(item) {
        const pageDiv = document.createElement('div');
        pageDiv.className = 'print-page';

        const labelGrid = document.createElement('div');
        labelGrid.className = 'label-grid';

        const makeCell = (cellClass, textClass, fontSize, text) => {
            const cell = document.createElement('div');
            cell.className = cellClass;
            const inner = document.createElement('div');
            inner.className = textClass;
            inner.style.fontSize = fontSize;
            inner.textContent = text;
            cell.appendChild(inner);
            return cell;
        };

        labelGrid.appendChild(makeCell('grid-cell col-left', 'auto-fit-left', item.vendorFs || '16px', item.vendor || '廠商名稱'));
        labelGrid.appendChild(makeCell('grid-cell', 'auto-fit-right', item.line1Fs || '22px', item.line1 || ''));
        labelGrid.appendChild(makeCell('grid-cell', 'auto-fit-right', item.line2Fs || '22px', item.line2 || ''));
        labelGrid.appendChild(makeCell('grid-cell', 'auto-fit-right', item.line3Fs || '22px', item.line3 || ''));

        pageDiv.appendChild(labelGrid);
        return pageDiv;
    }

    function printSingle() {
        if (!batchPrintContainer) return;
        batchPrintContainer.innerHTML = '';

        const vendorText = getCleanText(previewVendor) || '廠商名稱';
        const item = {
            vendor: vendorText,
            line1: getCleanText(labelItem1),
            line2: getCleanText(labelWrapper2),
            line3: getCleanText(labelWrapper3),
            vendorFs: autoFitLeft(previewVendor),
            line1Fs: autoFitRight(labelItem1),
            line2Fs: autoFitRight(labelWrapper2),
            line3Fs: autoFitRight(labelWrapper3)
        };

        if (!item.line1 && !item.line2 && !item.line3) {
            alert('目前沒有可列印的標籤內容！');
            return;
        }

        batchPrintContainer.appendChild(createPrintPage(item));
        document.title = vendorText;
        window.print();
    }

    function printBatch() {
        if (batchItems.length === 0) {
            alert('目前清單是空的！');
            return;
        }
        if (!batchPrintContainer) return;
        batchPrintContainer.innerHTML = '';

        batchItems.forEach(item => {
            batchPrintContainer.appendChild(createPrintPage(item));
        });

        const vendorSet = new Set(batchItems.map(item => item.vendor));
        const printTitle = vendorSet.size === 1
            ? `${batchItems[0].vendor}_批次標籤`
            : '多廠商_批次標籤';

        document.title = printTitle;
        window.print();
    }

    window.addEventListener('afterprint', () => {
        if (batchPrintContainer) batchPrintContainer.innerHTML = '';
        const meta = CONFIG.modes[currentMode];
        document.title = `${meta.label} 標籤 | ${CONFIG.appName}`;
    });

    // ================= 預覽縮放與事件監聽 =================
    function updatePreviewScale() {
        const container = document.querySelector('.label-preview-container');
        const wrapper = document.querySelector('.preview-scale-wrapper');
        if (!container || !wrapper || !printArea) return;

        const baseWidth = printArea.offsetWidth;
        const baseHeight = printArea.offsetHeight;
        if (!baseWidth || !baseHeight) return;

        const availableWidth = Math.max(1, container.clientWidth - 8);
        const scale = Math.min(2.25, availableWidth / baseWidth);

        printArea.style.setProperty('--preview-scale', scale);
        wrapper.style.width = `${baseWidth * scale}px`;
        wrapper.style.height = `${baseHeight * scale}px`;
    }

    if (heightInput) heightInput.addEventListener('input', () => updateCalculations(false));
    if (widthInput) widthInput.addEventListener('input', () => updateCalculations(false));

    // 防止滑鼠滾輪在數字輸入框意外變更數值
    document.addEventListener('wheel', () => {
        if (document.activeElement && document.activeElement.type === 'number') {
            document.activeElement.blur();
        }
    }, { passive: true });

    if (printArea) {
        const resizeObserver = new ResizeObserver(() => {
            updatePreviewScale();
            autoFitAll();
        });
        resizeObserver.observe(printArea);
        const previewContainer = document.querySelector('.label-preview-container');
        if (previewContainer) resizeObserver.observe(previewContainer);
    }

    // ================= JSON 儲存與讀取 (V2 標準格式) =================
    function determineBatchModeMeta(items) {
        const modes = new Set(items.map(it => it.mode || 'cm'));
        if (modes.size === 1) {
            const onlyMode = [...modes][0];
            const meta = CONFIG.modes[onlyMode] || CONFIG.modes.cm;
            return { defaultMode: meta.id, prefix: meta.filePrefix };
        }
        return { defaultMode: items[0]?.mode || currentMode, prefix: '混合' };
    }

    async function exportBatchToJson() {
        if (batchItems.length === 0) {
            alert('目前清單是空的，沒有可以儲存的標籤！');
            return;
        }

        const { defaultMode } = determineBatchModeMeta(batchItems);
        const payload = {
            schemaVersion: CONFIG.schemaVersion,
            app: 'label-printer',
            exportedAt: new Date().toISOString(),
            defaultMode: defaultMode,
            items: batchItems.map(item => ({
                mode: item.mode || 'cm',
                vendor: item.vendor || '廠商名稱',
                line1: item.line1 || '',
                line2: item.line2 || '',
                line3: item.line3 || '',
                line2Text: item.line2Text || '',
                line2Selects: Array.isArray(item.line2Selects) ? item.line2Selects : [],
                line3Text: item.line3Text || '',
                line3Selects: Array.isArray(item.line3Selects) ? item.line3Selects : [],
                vendorFs: item.vendorFs || '16px',
                line1Fs: item.line1Fs || '22px',
                line2Fs: item.line2Fs || '22px',
                line3Fs: item.line3Fs || '22px',
                selected: false
            }))
        };

        const dataStr = JSON.stringify(payload, null, 2);

        const vendorSet = new Set(batchItems.map(item => item.vendor));
        const vendorName = vendorSet.size === 1 ? batchItems[0].vendor : '多廠商';

        const now = new Date();
        const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const timeStr = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
        const defaultFilename = `${vendorName}_${dateStr}_${timeStr}.label`;

        try {
            if (window.showSaveFilePicker) {
                const handle = await window.showSaveFilePicker({
                    id: 'label-merged-save-dir',
                    suggestedName: defaultFilename,
                    types: [
                        {
                            description: '標籤檔 (.label)',
                            accept: { 'application/json': ['.label'] }
                        },
                        {
                            description: '舊版 JSON 標籤檔 (.json)',
                            accept: { 'application/json': ['.json'] }
                        }
                    ]
                });
                const writable = await handle.createWritable();
                await writable.write(dataStr);
                await writable.close();
                showToast(`💾 已儲存：${handle.name}`);
            } else {
                fallbackDownload(dataStr, defaultFilename);
                showToast(`💾 已下載：${defaultFilename}`);
            }
        } catch (err) {
            if (err.name !== 'AbortError') {
                console.error('無法開啟儲存視窗，改用傳統下載:', err);
                fallbackDownload(dataStr, defaultFilename);
            }
        }
    }

    function fallbackDownload(dataStr, filename) {
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function normalizeBatchItem(rawItem, fallbackMode) {
        const mode = rawItem.mode && CONFIG.modes[rawItem.mode] ? rawItem.mode : (fallbackMode || 'cm');
        return {
            mode,
            vendor: rawItem.vendor || '廠商名稱',
            line1: rawItem.line1 || '',
            line2: rawItem.line2 || '',
            line3: rawItem.line3 || '',
            line2Text: rawItem.line2Text !== undefined ? rawItem.line2Text : (rawItem.line2 || ''),
            line2Selects: Array.isArray(rawItem.line2Selects) ? rawItem.line2Selects : [],
            line3Text: rawItem.line3Text !== undefined ? rawItem.line3Text : (rawItem.line3 || ''),
            line3Selects: mode === 'tai' && Array.isArray(rawItem.line3Selects) ? rawItem.line3Selects : [],
            vendorFs: rawItem.vendorFs || '16px',
            line1Fs: rawItem.line1Fs || '22px',
            line2Fs: rawItem.line2Fs || '22px',
            line3Fs: rawItem.line3Fs || '22px',
            selected: false
        };
    }

    function loadImportedPayload(parsed, historyLabel) {
        let rawItems = null;
        let targetMode = currentMode;

        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
            rawItems = parsed.items;
            if (parsed.defaultMode && CONFIG.modes[parsed.defaultMode]) {
                targetMode = parsed.defaultMode;
            } else if (rawItems.length > 0 && rawItems[0].mode && CONFIG.modes[rawItems[0].mode]) {
                targetMode = rawItems[0].mode;
            }
        } else if (Array.isArray(parsed)) {
            rawItems = parsed;
            if (rawItems.length > 0 && rawItems[0].mode && CONFIG.modes[rawItems[0].mode]) {
                targetMode = rawItems[0].mode;
            }
        }

        if (!rawItems) {
            alert('檔案格式不正確，無法讀取標籤資料。');
            return false;
        }

        flushPendingHistory();
        batchItems = rawItems.map(item => normalizeBatchItem(item, targetMode));
        setModeUI(targetMode);
        resetEditMode();
        updatePreviewScale();
        autoFitAll();
        updateBatchUI();
        saveHistory(historyLabel);
        showToast(`📂 已載入 ${batchItems.length} 張標籤`);
        return true;
    }

    function readJsonFile(file, historyLabel) {
        if (!file) return;
        const lowerName = (file.name || '').toLowerCase();
        if (file.type !== 'application/json' && !lowerName.endsWith('.label') && !lowerName.endsWith('.json')) {
            alert('格式錯誤：請選擇正確的標籤檔 (.label 或 .json)！');
            return;
        }

        const reader = new FileReader();
        reader.onload = function (e) {
            try {
                const parsed = JSON.parse(e.target.result);
                loadImportedPayload(parsed, historyLabel);
            } catch (error) {
                alert('解析檔案時發生錯誤，請確認這是否為系統匯出的標籤檔。');
                console.error(error);
            }
        };
        reader.readAsText(file);
    }

    function importBatchFromJson(event) {
        const file = event.target.files[0];
        if (file) {
            readJsonFile(file, '讀取標籤檔');
        }
        event.target.value = '';
    }

    // ================= 外部檔案拖曳讀取（與內部拖曳排序完全隔離） =================
    function isExternalFileDrag(e) {
        if (!e.dataTransfer || !e.dataTransfer.types) return false;
        return Array.from(e.dataTransfer.types).includes('Files');
    }

    let fileDragDepth = 0;

    window.addEventListener('dragenter', (e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        fileDragDepth++;
        if (dropOverlay) dropOverlay.classList.add('visible');
    });

    window.addEventListener('dragover', (e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (e) => {
        if (!isExternalFileDrag(e)) return;
        fileDragDepth = Math.max(0, fileDragDepth - 1);
        if (fileDragDepth === 0 && dropOverlay) {
            dropOverlay.classList.remove('visible');
        }
    });

    window.addEventListener('drop', (e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        fileDragDepth = 0;
        if (dropOverlay) dropOverlay.classList.remove('visible');

        const file = e.dataTransfer.files[0];
        readJsonFile(file, '拖曳讀取標籤檔');
    });

    // ================= 網址資料解析（支援 ?data=、#data=、#zdata=、#zimport=、#local=） =================
    async function decompressBase64Url(b64url) {
        let b64 = String(b64url).replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const binStr = atob(b64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) {
            bytes[i] = binStr.charCodeAt(i);
        }
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('瀏覽器不支援 DecompressionStream');
        }
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
        return await new Response(stream).text();
    }

    function extractUrlPayloadInfo() {
        const hash = window.location.hash ? window.location.hash.slice(1) : '';
        if (hash) {
            const hashParams = new URLSearchParams(hash);
            if (hashParams.get('local')) {
                return { kind: 'local', value: hashParams.get('local') };
            }
            if (hashParams.get('zimport')) {
                return { kind: 'zlib', value: hashParams.get('zimport') };
            }
            if (hashParams.get('zdata')) {
                return { kind: 'zlib', value: hashParams.get('zdata') };
            }
            const plainHash = hashParams.get('data') || hashParams.get('import');
            if (plainHash) {
                return { kind: 'plain', value: plainHash };
            }
        }

        const searchParams = new URLSearchParams(window.location.search);
        const plainQuery = searchParams.get('data') || searchParams.get('import');
        if (plainQuery) {
            return { kind: 'plain', value: plainQuery };
        }
        return null;
    }

    function applyAiSnippingData(parsedData) {
        const customerCode = parsedData.customer_code;
        const items = parsedData.items;

        if (customerCode && previewVendor) {
            const vendorMatch = vendorData.find(v => v.id.toUpperCase() === String(customerCode).toUpperCase());
            previewVendor.innerText = vendorMatch ? vendorMatch.name : customerCode;
            autoFitLeft(previewVendor);
        }

        if (!Array.isArray(items) || items.length === 0) return;

        let firstItemMode = null;

        items.forEach(item => {
            if (!item.height || !item.width) return;

            const itemMode = isCmUnit(item.unit) ? 'cm' : 'tai';
            if (!firstItemMode) firstItemMode = itemMode;

            setModeUI(itemMode);

            if (heightInput) heightInput.value = item.height;
            if (widthInput) widthInput.value = item.width;
            if (labelItem1) labelItem1.innerText = '';
            if (labelItem2) labelItem2.innerText = '';
            if (labelItem3) labelItem3.innerText = '';
            if (labelTags2) labelTags2.textContent = '';
            if (labelTags3) labelTags3.textContent = '';
            if (selectContainer2) selectContainer2.innerHTML = '';
            if (selectContainer3) selectContainer3.innerHTML = '';

            updateCalculations(true);

            if (item.remarks) {
                const parsedRemarks = parseAndSortRemarks(item.remarks, itemMode);

                if (parsedRemarks.midSelects.length > 0) {
                    populateSelects(2, parsedRemarks.midSelects);
                }
                if (labelItem2 && parsedRemarks.midText) {
                    labelItem2.innerText = parsedRemarks.midText;
                }
                autoFitRight(labelWrapper2);

                if (itemMode === 'tai') {
                    if (parsedRemarks.botSelects.length > 0) {
                        populateSelects(3, parsedRemarks.botSelects);
                    }
                    if (labelItem3 && parsedRemarks.botText) {
                        labelItem3.innerText = parsedRemarks.botText;
                    }
                    autoFitRight(labelWrapper3);
                }
            }

            const qty = Math.max(1, parseInt(item.qty, 10) || 1);
            for (let i = 0; i < qty; i++) {
                addToBatch();
            }
        });

        if (firstItemMode) {
            updatePreviewScale();
            autoFitAll();
        }
    }

    async function bootstrapFromUrl() {
        const info = extractUrlPayloadInfo();
        if (!info) return;

        isRestoringState = true;
        try {
            let jsonText = '';

            if (info.kind === 'local') {
                // 僅允許連回本機 127.0.0.1 暫存通道，確保安全
                if (!/^http:\/\/127\.0\.0\.1:\d+\/payload\?token=[A-Za-z0-9_-]+$/.test(info.value)) {
                    throw new Error('不合法的本機資料來源網址');
                }
                const res = await fetch(info.value, { cache: 'no-store' });
                if (!res.ok) throw new Error(`讀取本機資料失敗 (HTTP ${res.status})`);
                jsonText = await res.text();
            } else if (info.kind === 'zlib') {
                jsonText = await decompressBase64Url(info.value);
            } else {
                jsonText = info.value;
                if (jsonText.startsWith('%7B') || jsonText.startsWith('%5B')) {
                    jsonText = decodeURIComponent(jsonText);
                }
            }

            const parsedData = JSON.parse(jsonText);

            // 判斷是「已儲存標籤檔格式」還是「AI 截圖原始資料格式」
            const isSavedBatch =
                (parsedData && (parsedData.app === 'label-printer' || parsedData.schemaVersion >= 2) && Array.isArray(parsedData.items)) ||
                Array.isArray(parsedData);

            if (isSavedBatch) {
                loadImportedPayload(parsedData, '網址載入標籤檔');
            } else {
                applyAiSnippingData(parsedData);
            }

            window.history.replaceState({}, document.title, window.location.pathname);
        } catch (error) {
            console.error('解析網址資料失敗:', error);
            if (info.kind === 'local') {
                alert('無法從本機通道自動載入檔案（可能已逾時或被瀏覽器擋下），請改用「📂 讀取標籤檔」或直接將檔案拖曳進視窗。');
            } else {
                showToast('⚠️ 網址資料解析失敗');
            }
        } finally {
            isRestoringState = false;
        }
    }

    // ================= 初始化 =================
    window.addEventListener('DOMContentLoaded', async () => {
        setModeUI(CONFIG.defaultMode || 'cm');

        // 先計算好預覽區實際尺寸，再帶入網址資料，確保 autoFit 測量準確
        updatePreviewScale();
        autoFitAll();

        await bootstrapFromUrl();
        initHistory();

        setTimeout(() => {
            updatePreviewScale();
            autoFitAll();
        }, 60);
    });

    // ================= 匯出全域函式供 HTML onclick 使用 =================
    window.switchMode = switchMode;
    window.openVendorModal = openVendorModal;
    window.closeVendorModal = closeVendorModal;
    window.applyVendor = applyVendor;
    window.copyResult = copyResult;
    window.addSelect = addSelect;
    window.selectAllText = selectAllText;
    window.focusEditable = focusEditable;
    window.handleManualEdit = handleManualEdit;
    window.addToBatch = addToBatch;
    window.editBatchItem = editBatchItem;
    window.removeBatchItem = removeBatchItem;
    window.clearBatch = clearBatch;
    window.toggleSelectAll = toggleSelectAll;
    window.toggleItemSelection = toggleItemSelection;
    window.applyToSelected = applyToSelected;
    window.printSingle = printSingle;
    window.printBatch = printBatch;
    window.resetForm = resetForm;
    window.undo = undo;
    window.redo = redo;
    window.exportBatchToJson = exportBatchToJson;
    window.importBatchFromJson = importBatchFromJson;
})();
