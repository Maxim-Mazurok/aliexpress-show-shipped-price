"use strict";
void (async () => {
    const waitForSelectorToAppear = async (selector, within, signal) => {
        let element;
        do {
            if (signal?.aborted) {
                throw new Error(`Aborted waiting for selector: ${selector}`);
            }
            element = (within ?? document).querySelector(selector);
            if (!element) {
                console.log(`Waiting for selector: ${selector}`);
                await new Promise((resolve) => requestAnimationFrame(resolve));
            }
        } while (!element);
        console.log(`Selector appeared: ${selector}`);
        return element;
    };
    function trySelectors(selectors, element) {
        for (const selector of selectors) {
            const found = element.querySelector(selector);
            if (found)
                return found;
        }
    }
    const waitForSelectorToHaveSomeText = async (selector, within, signal) => {
        let element;
        do {
            if (signal?.aborted) {
                throw new Error(`Aborted waiting for text in selector: ${selector}`);
            }
            element = (within ?? document).querySelector(selector);
            if (element?.textContent?.trim()) {
                break;
            }
            console.log(`Waiting for text in selector: ${selector}`);
            await new Promise((resolve) => requestAnimationFrame(resolve));
        } while (!element?.textContent?.trim());
        console.log(`Selector appeared with some text: ${selector}`);
        return element;
    };
    const waitForSelectorsToAppearAndHaveSomeText = async (selectors, within) => {
        const abortController = new AbortController();
        const waits = selectors.map((selector) => waitForSelectorToAppearAndHaveSomeText(selector, within, abortController.signal));
        try {
            return await Promise.race(waits);
        }
        finally {
            abortController.abort();
        }
    };
    const waitForSelectorToAppearAndHaveSomeText = async (selector, within, signal) => {
        await waitForSelectorToAppear(selector, within, signal);
        return waitForSelectorToHaveSomeText(selector, within, signal);
    };
    const tryToClick = (selector, within) => {
        const element = (within ?? document).querySelector(selector);
        if (!element) {
            console.error(`Element not found for selector: ${selector}`);
            return false;
        }
        if (!("click" in element) || typeof element.click !== "function") {
            // Isn't possible in theory, but just in case (TS asked for this)
            console.error(`Element is not clickable for selector: ${selector}`);
            return false;
        }
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call
        element.click();
        return true;
    };
    const internalPriceLineClass = `aliexpress-show-shipped-price`;
    const getProductPriceLine = (card) => {
        const priceLineSelectors = [
            `[class^="multi--price--"]`,
            `[class^="us--price--"]`,
        ];
        const tryPriceSelectors = () => trySelectors(priceLineSelectors, card);
        function tryCurrencySymbol() {
            // Find the first element with a style attribute containing "currency-symbol"
            const element = card.querySelector('[style*="currency-symbol"]');
            if (!element)
                return null; // If no such element is found, return null
            // Find the closest parent <div>
            return element.closest("div");
        }
        function tryPriceRegex() {
            const priceRegex = /^AU\$\d+(\.\d+)?$/;
            for (const element of card.querySelectorAll("*")) {
                if (priceRegex.test(element.textContent ?? ""))
                    return element;
            }
        }
        for (const fn of [tryPriceSelectors, tryCurrencySymbol, tryPriceRegex]) {
            const result = fn();
            if (result)
                return result;
        }
        return null;
    };
    // Fixes https://github.com/Maxim-Mazurok/aliexpress-show-shipped-price/issues/9:
    // supports prices with a decimal comma ("€1.234,56" -> 1234.56).
    // The last separator wins; a 3-digit group after it is treated as a thousands
    // separator ("$1,000" -> 1000), since AliExpress prices use 2 decimal places.
    const parseNumber = (text) => {
        const cleaned = text.replace(/[^0-9.,]/g, ``);
        const digits = cleaned.replace(/[.,]/g, ``);
        if (!digits)
            return Number(text.replace(/[^0-9.]/g, ``)); // no digits: keep the old behavior ("Free shipping" -> 0)
        if (!cleaned.includes(`.`) && !cleaned.includes(`,`))
            return Number(digits);
        const lastSeparator = Math.max(cleaned.lastIndexOf(`.`), cleaned.lastIndexOf(`,`));
        const intDigits = cleaned.slice(0, lastSeparator).replace(/[.,]/g, ``);
        const frac = cleaned.slice(lastSeparator + 1);
        return frac.length === 3
            ? Number(intDigits + frac)
            : Number(`${intDigits}.${frac}`);
    };
    // Some unconditional fees use a word-like symbol ("zł", "Kč"), not a
    // Unicode currency sign. Match known currency markers, not arbitrary text.
    const currencyMarkers = new Set(["zł", "Kč"]);
    if (Reflect.has(Intl, "supportedValuesOf")) {
        for (const currency of Intl.supportedValuesOf("currency")) {
            currencyMarkers.add(currency);
            const symbol = new Intl.NumberFormat("en", {
                style: "currency", currency, currencyDisplay: "narrowSymbol",
            }).formatToParts(0).find(part => part.type === "currency");
            if (symbol)
                currencyMarkers.add(symbol.value);
        }
    }
    const shippingFee = (text) => {
        if (/^free\s+shipping$/i.test(text))
            return 0;
        const fee = text.replace(/^shipping\s*:\s*/i, "");
        // Accept a single fee, never extract a price from a conditional offer.
        const amount = /^(\D*?)(\d+(?:[.,]\d+|[ \u00a0\u202f]\d{3})*)(\D*)$/u.exec(fee);
        if (!amount)
            return;
        const prefix = amount[1].trim();
        const suffix = amount[3].trim();
        if (prefix && suffix)
            return;
        const currency = prefix || suffix;
        if (!currency && fee === text)
            return;
        if (currency &&
            !/^(?:[A-Z]{1,3}\$|\p{Sc})$/u.test(currency) &&
            !currencyMarkers.has(currency))
            return;
        return parseNumber(amount[2]);
    };
    const totals = new Map();
    const productCards = document.querySelectorAll(`.search-item-card-wrapper-gallery`);
    for (const card of productCards) {
        console.log(`Processing card:`, card);
        card.querySelector(`.${internalPriceLineClass}`)?.remove();
        if (!tryToClick(`span[title="See preview"]`, card))
            continue; // fixes https://github.com/Maxim-Mazurok/aliexpress-show-shipped-price/issues/4
        const productPriceElement = await waitForSelectorsToAppearAndHaveSomeText([
            `.pdp-comp-price-current`,
            `[class^="price-default--current--"]`,
        ]);
        const priceText = productPriceElement.textContent ?? "";
        const productPrice = /\d/.test(priceText) ? parseNumber(priceText) : NaN;
        const shippingCostElement = await waitForSelectorToAppearAndHaveSomeText(`.dynamic-shipping-line:first-child`);
        const shippingText = (shippingCostElement.textContent ?? "").trim();
        const cost = shippingFee(shippingText);
        if (!tryToClick(`button[aria-label="Close"]`))
            continue; // Shouldn't happen, unless AliExpress changed something
        const productPriceLine = getProductPriceLine(card);
        if (!productPriceLine) {
            console.error(`Price line not found for card:`, card);
            continue;
        }
        const label = document.createElement("div");
        label.className = internalPriceLineClass;
        if (cost === undefined) {
            label.textContent = `Shipping cost unknown: ${shippingText}`;
        }
        else if (!Number.isFinite(productPrice + cost)) {
            label.textContent = "Shipped total unknown";
        }
        else {
            const displayedTotal = (productPrice + cost).toFixed(2);
            // Sort the actual list child (which may wrap the gallery card), using
            // the same precision as its label so equally priced cards stay in order.
            const listChild = card.closest("#card-list > *");
            if (listChild)
                totals.set(listChild, Number(displayedTotal));
            const price = document.createElement("b");
            price.textContent = `$${displayedTotal}`;
            label.append("Shipped: ", price);
        }
        productPriceLine.appendChild(label);
    }
    const container = document.querySelector(`#card-list`);
    if (!container) {
        console.error(`Container not found, can't sort`);
        return;
    }
    const sortedDivs = Array.from(container.children).sort((a, b) => {
        const aTotal = totals.get(a);
        const bTotal = totals.get(b);
        if (aTotal === bTotal)
            return 0; // Keep ties and unknowns in their original order.
        return (aTotal ?? Infinity) - (bTotal ?? Infinity);
    });
    container.innerHTML = "";
    sortedDivs.forEach((div) => container.appendChild(div));
})();
