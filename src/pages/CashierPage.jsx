import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Plus, Search, Square, Trash2, Wallet, X } from 'lucide-react';
import { getProductByBarcode, searchProductsQuick } from '../api/products.api';
import { cancelSale, completeSale, createSale, listMySales, updateSaleItems } from '../api/sales.api';
import { endShift, getCurrentShift, startShift } from '../api/shifts.api';
import { createDebtor, listDebtors } from '../api/debtors.api';
import { useAuth } from '../auth/AuthContext';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { PAYMENT_METHODS } from '../data/paymentMethods';
import { roundQuantity, stepFor, isFractionalUnit, unitSuffix } from '../data/units';

// 'mixed' is excluded too — it has its own toggle+amount UI below this row
// (see the "Aralash to'lov" block in the render) rather than being a plain
// button here.
const CASHIER_PAYMENT_METHODS = PAYMENT_METHODS.filter((m) => m.value !== 'nasiya' && m.value !== 'mixed');
// Aralash to'lov can also include a nasiya slice (needs a debtor picked via
// the modal below), unlike the plain button row above which keeps nasiya as
// its own dedicated full-amount flow.
const MIXED_METHODS = PAYMENT_METHODS.filter((m) => m.value !== 'mixed');

// Bolds the substring of `name` that matched `query`, for the search dropdown.
function highlightMatch(name, query) {
  const idx = name.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return name;
  return (
    <>
      {name.slice(0, idx)}
      <span className="font-semibold text-primary">{name.slice(idx, idx + query.length)}</span>
      {name.slice(idx + query.length)}
    </>
  );
}

export function CashierPage() {
  const { user } = useAuth();
  const isCashier = user?.role === 'cashier';
  // This app always serves alohida markets, which are always Pro (see
  // Market.js's `alohida` comment) — so nasiya only needs a permission
  // check here, unlike client/'s CashierPage which also gates on plan.
  const canNasiya = user?.role === 'owner' || user?.permissions?.includes('nasiya');

  // Owners aren't shift-tracked (see server's Shift model) — only cashiers
  // must start a shift before the till works.
  const [shift, setShift] = useState(null);
  const [shiftLoading, setShiftLoading] = useState(isCashier);
  const [shiftStarting, setShiftStarting] = useState(false);

  useEffect(() => {
    if (!isCashier) return;
    getCurrentShift()
      .then((data) => setShift(data.shift))
      .finally(() => setShiftLoading(false));
  }, [isCashier]);

  async function handleStartShift() {
    setShiftStarting(true);
    try {
      const { shift: newShift } = await startShift();
      setShift(newShift);
    } finally {
      setShiftStarting(false);
    }
  }

  async function handleEndShift() {
    await endShift();
    setShift(null);
  }

  const [tickets, setTickets] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [manualBarcode, setManualBarcode] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  // Only meaningful when multiple suggestions are showing — lets the cashier
  // tick several matches and drop them into the cart in one action instead
  // of re-typing the search after every single pick.
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState(() => new Set());
  const [scanError, setScanError] = useState('');
  const [completing, setCompleting] = useState(false);
  // Keyed by ticket id so switching tabs never leaks one ticket's selected
  // payment method onto another. 'mixed' is one of the values this can hold,
  // alongside the plain cash/card/online methods.
  const [paymentMethods, setPaymentMethods] = useState({});
  // Mixed ("aralash") payment UI state per ticket id — which of
  // cash/card/online are toggled on, and the amount typed for each.
  const [mixedByTicket, setMixedByTicket] = useState({});
  // Optional free-text customer tag for a cash/card/online(/mixed) sale —
  // lets a cashier note who bought it without them being a registered
  // nasiya debtor. Keyed by ticket id for the same reason as paymentMethods
  // above. Not used for the standalone Nasiya button flow — sales.
  // controller.js's complete() falls back to the chosen debtor's name there
  // instead (see handleNasiyaPick's 'full' branch).
  const [customerNames, setCustomerNames] = useState({});
  // In-progress edits to a line's quantity field, keyed by productId — lets
  // a cashier type "30" once for a bulk item instead of tapping "+" 30 times.
  const [qtyDrafts, setQtyDrafts] = useState({});
  // In-progress edits to a line's price field, keyed by productId — lets a
  // cashier give a one-off discount to a client at checkout (see
  // updateItems() in sales.controller.js).
  const [priceDrafts, setPriceDrafts] = useState({});

  const [nasiyaOpen, setNasiyaOpen] = useState(false);
  const [nasiyaQuery, setNasiyaQuery] = useState('');
  const [nasiyaDebtors, setNasiyaDebtors] = useState([]);
  const [nasiyaAdding, setNasiyaAdding] = useState(false);
  const [nasiyaError, setNasiyaError] = useState('');
  const [nasiyaBusy, setNasiyaBusy] = useState(false);
  // 'full' = the standalone Nasiya button (whole sale on credit); 'mixed' =
  // picking a debtor for the nasiya slice inside Aralash to'lov. Both reuse
  // the same picker modal/state above — this just tells handleNasiyaPick
  // which one to do on a pick.
  const [nasiyaMode, setNasiyaMode] = useState('full');

  useEffect(() => {
    listMySales().then((data) => {
      setTickets(data.sales);
      setActiveId(data.sales[0]?._id || null);
    });
  }, []);

  const activeTicket = useMemo(() => tickets.find((t) => t._id === activeId), [tickets, activeId]);

  // Cart edits (scan, +/-, remove) must never overlap for the same ticket —
  // a fast scanner can fire the next mutation before the previous network
  // round-trip finishes, and MongoDB's optimistic-concurrency versioning
  // correctly rejects overlapping writes to the same Sale document. Queue
  // mutations per ticket so they always run one at a time, in order, against
  // the latest known state.
  const ticketsRef = useRef([]);
  useEffect(() => {
    ticketsRef.current = tickets;
  }, [tickets]);
  const mutationQueueRef = useRef({});

  function enqueueMutation(ticketId, fn) {
    const prevChain = mutationQueueRef.current[ticketId] || Promise.resolve();
    const result = prevChain.then(fn, fn);
    mutationQueueRef.current[ticketId] = result.catch(() => {});
    return result;
  }

  async function applyItemsChange(ticketId, mutate) {
    return enqueueMutation(ticketId, async () => {
      const current = ticketsRef.current.find((t) => t._id === ticketId);
      // `price` is carried forward on every mutation (quantity +/-, remove,
      // etc.) so a cashier's discount survives until explicitly changed —
      // see updateItems() in sales.controller.js, which re-resolves the
      // catalog price whenever `price` is omitted.
      const items = current.items.map((i) => ({ productId: i.product, quantity: i.quantity, price: i.price }));
      mutate(items);
      const filtered = items.filter((i) => i.quantity > 0);
      const { sale } = await updateSaleItems(ticketId, filtered);
      ticketsRef.current = ticketsRef.current.map((t) => (t._id === sale._id ? sale : t));
      setTickets((prev) => prev.map((t) => (t._id === sale._id ? sale : t)));
      return sale;
    });
  }

  async function handleNewTicket() {
    const { sale } = await createSale();
    ticketsRef.current = [...ticketsRef.current, sale];
    setTickets((prev) => [...prev, sale]);
    setActiveId(sale._id);
    return sale;
  }

  // Shared by a barcode scan and a search-dropdown pick — adds one unit of
  // each already-resolved product to the active ticket in a single mutation,
  // so picking several checked suggestions at once doesn't race.
  async function addProductsToCart(products) {
    const ticket = activeTicket || (await handleNewTicket());
    try {
      await applyItemsChange(ticket._id, (items) => {
        for (const product of products) {
          const existing = items.find((i) => i.productId === product._id);
          if (existing) {
            existing.quantity += 1;
          } else {
            items.push({ productId: product._id, quantity: 1 });
          }
        }
      });
    } catch (err) {
      setScanError(err.message);
    }
  }

  async function addProductToCart(product) {
    await addProductsToCart([product]);
  }

  async function handleScan(barcode) {
    setScanError('');
    setManualBarcode('');
    setSuggestions([]);
    setShowSuggestions(false);

    let product;
    try {
      ({ product } = await getProductByBarcode(barcode));
    } catch (err) {
      setScanError(`"${barcode}" topilmadi`);
      return;
    }

    await addProductToCart(product);
  }

  useBarcodeScanner(handleScan);

  // Debounced name search as the cashier types — lets them find a product
  // without knowing its barcode. Skipped once a suggestion was just picked
  // (manualBarcode is cleared then) so the dropdown doesn't immediately
  // reopen on an empty query.
  useEffect(() => {
    const query = manualBarcode.trim();
    if (!query) {
      setSuggestions([]);
      setSelectedSuggestionIds(new Set());
      return;
    }
    const timer = setTimeout(() => {
      searchProductsQuick(query)
        .then(({ products }) => {
          setSuggestions(products);
          setHighlightIndex(-1);
          setSelectedSuggestionIds(new Set());
        })
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [manualBarcode]);

  async function selectSuggestion(product) {
    setScanError('');
    setManualBarcode('');
    setSuggestions([]);
    setShowSuggestions(false);
    setHighlightIndex(-1);
    setSelectedSuggestionIds(new Set());
    await addProductToCart(product);
  }

  function toggleSuggestionSelection(productId) {
    const product = suggestions.find((p) => p._id === productId);
    if (!product || product.stock <= 0) return;
    setSelectedSuggestionIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  }

  // Out-of-stock suggestions are rendered disabled and never selectable, so
  // "select all" only ever targets the ones that can actually be added —
  // otherwise one unavailable item in the batch would get the whole
  // multi-add rejected by the server's stock check (see updateItems).
  function toggleSelectAllSuggestions() {
    const selectableIds = suggestions.filter((p) => p.stock > 0).map((p) => p._id);
    setSelectedSuggestionIds((prev) =>
      prev.size === selectableIds.length ? new Set() : new Set(selectableIds)
    );
  }

  async function confirmSelectedSuggestions() {
    const chosen = suggestions.filter((p) => selectedSuggestionIds.has(p._id));
    if (chosen.length === 0) return;
    setScanError('');
    setManualBarcode('');
    setSuggestions([]);
    setShowSuggestions(false);
    setHighlightIndex(-1);
    setSelectedSuggestionIds(new Set());
    await addProductsToCart(chosen);
  }

  // Skips over out-of-stock suggestions (rendered disabled) so arrow
  // navigation can't land the highlight on one.
  function nextSelectableIndex(list, from, dir) {
    if (!list.some((p) => p.stock > 0)) return -1;
    let i = from;
    for (let step = 0; step < list.length; step++) {
      i = (i + dir + list.length) % list.length;
      if (list[i].stock > 0) return i;
    }
    return from;
  }

  function handleSearchKeyDown(e) {
    if (!showSuggestions || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((i) => nextSelectableIndex(suggestions, i, 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => nextSelectableIndex(suggestions, i, -1));
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
      setHighlightIndex(-1);
    }
  }

  async function handleManualSubmit(e) {
    e.preventDefault();
    if (showSuggestions && highlightIndex >= 0 && suggestions[highlightIndex]?.stock > 0) {
      await selectSuggestion(suggestions[highlightIndex]);
      return;
    }
    if (!manualBarcode.trim()) return;
    await handleScan(manualBarcode.trim());
  }

  async function changeQuantity(productId, delta, unit) {
    setScanError('');
    try {
      await applyItemsChange(activeTicket._id, (items) => {
        const line = items.find((i) => i.productId === productId);
        line.quantity = roundQuantity(line.quantity + delta, unit);
      });
    } catch (err) {
      setScanError(err.message);
    }
  }

  async function commitQuantityDraft(productId, unit) {
    const draft = qtyDrafts[productId];
    setQtyDrafts((prev) => {
      const { [productId]: _omit, ...rest } = prev;
      return rest;
    });
    if (draft === undefined) return;
    // Uzbek/Russian keyboards use a comma as the decimal separator — accept
    // either when a cashier types a weight like "0,758".
    const value = Number(String(draft).replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return;
    setScanError('');
    try {
      await applyItemsChange(activeTicket._id, (items) => {
        const line = items.find((i) => i.productId === productId);
        line.quantity = isFractionalUnit(unit) ? roundQuantity(value, unit) : Math.floor(value);
      });
    } catch (err) {
      setScanError(err.message);
    }
  }

  async function commitPriceDraft(productId) {
    const draft = priceDrafts[productId];
    setPriceDrafts((prev) => {
      const { [productId]: _omit, ...rest } = prev;
      return rest;
    });
    if (draft === undefined) return;
    const value = Number(String(draft).replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return;
    setScanError('');
    try {
      await applyItemsChange(activeTicket._id, (items) => {
        const line = items.find((i) => i.productId === productId);
        line.price = value;
      });
    } catch (err) {
      setScanError(err.message);
    }
  }

  async function removeLine(productId) {
    setScanError('');
    try {
      await applyItemsChange(activeTicket._id, (items) => {
        const idx = items.findIndex((i) => i.productId === productId);
        if (idx >= 0) items.splice(idx, 1);
      });
    } catch (err) {
      setScanError(err.message);
    }
  }

  // Used both by the ticket tabs' hover-X (any ticket) and the "Savdoni
  // bekor qilish" button (always the active one).
  async function handleCancelTicket(ticketId) {
    const targetId = ticketId || activeTicket?._id;
    if (!targetId) return;
    await cancelSale(targetId);
    setTickets((prev) => prev.filter((t) => t._id !== targetId));
    setActiveId((prev) => {
      if (prev !== targetId) return prev;
      const remaining = ticketsRef.current.filter((t) => t._id !== targetId);
      return remaining[0]?._id || null;
    });
  }

  const selectedPayment = activeTicket ? paymentMethods[activeTicket._id] : null;
  const customerNameDraft = activeTicket ? customerNames[activeTicket._id] || '' : '';

  function setCustomerNameDraft(value) {
    if (!activeTicket) return;
    setCustomerNames((prev) => ({ ...prev, [activeTicket._id]: value }));
  }

  const EMPTY_MIXED = {
    cash: { on: false, amount: '' },
    card: { on: false, amount: '' },
    online: { on: false, amount: '' },
    nasiya: { on: false, amount: '', debtorId: null, debtorName: '' },
  };
  const activeMixed = activeTicket ? mixedByTicket[activeTicket._id] || EMPTY_MIXED : EMPTY_MIXED;
  const mixedSum = MIXED_METHODS.reduce((sum, m) => {
    if (!activeMixed[m.value].on) return sum;
    const v = Number(activeMixed[m.value].amount);
    return sum + (Number.isFinite(v) ? v : 0);
  }, 0);
  const mixedValid =
    MIXED_METHODS.some((m) => activeMixed[m.value].on) &&
    MIXED_METHODS.every((m) => !activeMixed[m.value].on || Number(activeMixed[m.value].amount) > 0) &&
    (!activeMixed.nasiya.on || !!activeMixed.nasiya.debtorId) &&
    !!activeTicket &&
    mixedSum === activeTicket.total;

  function selectPaymentMethod(value) {
    if (!activeTicket) return;
    setPaymentMethods((prev) => ({ ...prev, [activeTicket._id]: value }));
  }

  function toggleMixedMethod(method) {
    if (!activeTicket) return;
    const ticketId = activeTicket._id;
    setMixedByTicket((prev) => {
      const current = prev[ticketId] || EMPTY_MIXED;
      const wasOn = current[method].on;
      const next = { ...current[method], on: !wasOn, amount: wasOn ? '' : current[method].amount };
      if (method === 'nasiya' && wasOn) {
        next.debtorId = null;
        next.debtorName = '';
      }
      return { ...prev, [ticketId]: { ...current, [method]: next } };
    });
  }

  function setMixedAmount(method, value) {
    if (!activeTicket) return;
    const ticketId = activeTicket._id;
    setMixedByTicket((prev) => {
      const current = prev[ticketId] || EMPTY_MIXED;
      return { ...prev, [ticketId]: { ...current, [method]: { ...current[method], amount: value } } };
    });
  }

  async function finishTicket(paymentMethod, debtorId, breakdown, customerName) {
    const ticketId = activeTicket._id;
    await completeSale(ticketId, paymentMethod, debtorId, breakdown, customerName);
    setTickets((prev) => prev.filter((t) => t._id !== ticketId));
    setPaymentMethods((prev) => {
      const { [ticketId]: _omit, ...rest } = prev;
      return rest;
    });
    setMixedByTicket((prev) => {
      const { [ticketId]: _omit, ...rest } = prev;
      return rest;
    });
    setCustomerNames((prev) => {
      const { [ticketId]: _omit, ...rest } = prev;
      return rest;
    });
    await handleNewTicket();
  }

  async function handleComplete() {
    if (!activeTicket || activeTicket.items.length === 0 || !selectedPayment) return;
    if (selectedPayment === 'mixed' && !mixedValid) return;
    setCompleting(true);
    try {
      const trimmedCustomerName = customerNameDraft.trim() || undefined;
      if (selectedPayment === 'mixed') {
        const breakdown = MIXED_METHODS.filter((m) => activeMixed[m.value].on).map((m) => ({
          method: m.value,
          amount: Number(activeMixed[m.value].amount),
        }));
        await finishTicket(
          'mixed',
          activeMixed.nasiya.on ? activeMixed.nasiya.debtorId : undefined,
          breakdown,
          trimmedCustomerName
        );
      } else {
        await finishTicket(selectedPayment, undefined, undefined, trimmedCustomerName);
      }
    } catch (err) {
      setScanError(err.message);
    } finally {
      setCompleting(false);
    }
  }

  function openNasiyaPicker() {
    if (!activeTicket || activeTicket.items.length === 0) return;
    setNasiyaMode('full');
    setNasiyaError('');
    setNasiyaQuery('');
    setNasiyaAdding(false);
    setNasiyaOpen(true);
  }

  // Opens the same debtor picker, but for the nasiya slice inside Aralash
  // to'lov — picking a debtor here just fills activeMixed.nasiya rather than
  // completing the sale (see handleNasiyaPick's branch on nasiyaMode).
  function openMixedNasiyaPicker() {
    if (!activeTicket) return;
    setNasiyaMode('mixed');
    setNasiyaError('');
    setNasiyaQuery('');
    setNasiyaAdding(false);
    setNasiyaOpen(true);
  }

  useEffect(() => {
    if (!nasiyaOpen) return;
    const timer = setTimeout(() => {
      listDebtors(nasiyaQuery)
        .then((data) => setNasiyaDebtors(data.debtors))
        .catch((err) => setNasiyaError(err.message));
    }, 200);
    return () => clearTimeout(timer);
  }, [nasiyaOpen, nasiyaQuery]);

  async function handleNasiyaPick(debtor) {
    if (nasiyaMode === 'mixed') {
      const ticketId = activeTicket._id;
      setMixedByTicket((prev) => {
        const current = prev[ticketId] || EMPTY_MIXED;
        return {
          ...prev,
          [ticketId]: { ...current, nasiya: { ...current.nasiya, debtorId: debtor._id, debtorName: debtor.name } },
        };
      });
      setNasiyaOpen(false);
      return;
    }
    setNasiyaBusy(true);
    setNasiyaError('');
    try {
      await finishTicket('nasiya', debtor._id);
      setNasiyaOpen(false);
    } catch (err) {
      setNasiyaError(err.message);
    } finally {
      setNasiyaBusy(false);
    }
  }

  async function handleNasiyaAdd(e) {
    e.preventDefault();
    setNasiyaError('');
    const form = new FormData(e.target);
    const name = form.get('name');
    try {
      const { debtor } = await createDebtor({ name, phone: form.get('phone') });
      await handleNasiyaPick(debtor);
    } catch (err) {
      setNasiyaError(err.message);
    }
  }

  if (isCashier && shiftLoading) {
    return null;
  }

  if (isCashier && !shift) {
    return (
      <div className="flex h-full flex-1 flex-col items-center justify-center gap-4 rounded-box border border-dashed border-base-300 text-center">
        <p className="text-base-content/60">Kassani ishlatishdan oldin ishni boshlang.</p>
        <Button onClick={handleStartShift} disabled={shiftStarting}>
          <Play size={16} className="mr-1.5 inline" />
          {shiftStarting ? 'Boshlanmoqda...' : 'Ishni boshlash'}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-heading text-2xl font-semibold">Kassa</h1>
        {isCashier && (
          <button
            className="flex items-center gap-1.5 rounded-field px-3 py-1.5 text-sm text-base-content/50 hover:bg-error/10 hover:text-error"
            onClick={handleEndShift}
          >
            <Square size={14} /> Ishni tugatish
          </button>
        )}
      </div>

      {/* Ticket tabs */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tickets.map((t, idx) => (
          <div key={t._id} className="group relative animate-pop">
            <button
              onClick={() => setActiveId(t._id)}
              className={`rounded-field px-3 py-1.5 pr-6 text-sm font-medium transition-all ${
                t._id === activeId
                  ? 'text-primary-content shadow-[0_6px_16px_-6px_hsl(var(--primary-h)_var(--primary-s)_45%/0.55)]'
                  : 'bg-base-100 text-base-content/70 hover:bg-base-300 border border-base-300'
              }`}
              style={t._id === activeId ? { backgroundImage: 'var(--gradient-brand)' } : undefined}
            >
              Savdo {idx + 1}
              {t.items.length > 0 && <span className="ml-1 opacity-70">({t.items.length})</span>}
            </button>
            <button
              type="button"
              aria-label="Savdoni o'chirish"
              onClick={() => handleCancelTicket(t._id)}
              className={`absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-0.5 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/15 ${
                t._id === activeId ? 'text-primary-content' : 'text-base-content/50'
              }`}
            >
              <X size={12} />
            </button>
          </div>
        ))}
        <button
          onClick={handleNewTicket}
          className="flex items-center gap-1 rounded-field border border-dashed border-base-300 px-3 py-1.5 text-sm text-base-content/60 hover:bg-base-100"
        >
          <Plus size={16} /> Yangi savdo
        </button>
      </div>

      <form onSubmit={handleManualSubmit} className="mb-4 flex gap-2">
        <div className="relative w-full sm:w-72">
          <input
            className="input input-bordered w-full pr-8 font-mono"
            placeholder="Shtrix-kod yoki nomi bo'yicha qidiring..."
            value={manualBarcode}
            onChange={(e) => {
              setManualBarcode(e.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => setShowSuggestions(true)}
            onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
            onKeyDown={handleSearchKeyDown}
            autoFocus
          />
          {manualBarcode && (
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-base-content/40 hover:text-base-content/70"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setManualBarcode('');
                setSuggestions([]);
                setSelectedSuggestionIds(new Set());
              }}
              aria-label="Tozalash"
            >
              <X size={16} />
            </button>
          )}
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-box border border-base-300 bg-base-100 shadow-xl sm:w-[28rem]">
              {suggestions.length > 1 && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 border-b border-base-300 px-3 py-2 text-xs text-base-content/50 hover:bg-base-200"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={toggleSelectAllSuggestions}
                >
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs shrink-0"
                    checked={
                      selectedSuggestionIds.size > 0 &&
                      selectedSuggestionIds.size === suggestions.filter((p) => p.stock > 0).length
                    }
                    readOnly
                  />
                  Barchasini tanlash
                  <span className="ml-auto text-base-content/40">{suggestions.length} ta topildi</span>
                </button>
              )}
              <ul className="max-h-64 overflow-auto py-1">
                {suggestions.map((product, i) => {
                  const multi = suggestions.length > 1;
                  const checked = selectedSuggestionIds.has(product._id);
                  const outOfStock = product.stock <= 0;
                  return (
                    <li key={product._id}>
                      <button
                        type="button"
                        disabled={outOfStock}
                        className={`flex w-full items-start gap-2 px-3 py-2 text-left text-sm ${
                          outOfStock
                            ? 'cursor-not-allowed opacity-40'
                            : i === highlightIndex
                              ? 'bg-base-200'
                              : 'hover:bg-base-200'
                        }`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => !outOfStock && setHighlightIndex(i)}
                        onClick={() =>
                          !outOfStock && (multi ? toggleSuggestionSelection(product._id) : selectSuggestion(product))
                        }
                      >
                        {multi ? (
                          <input
                            type="checkbox"
                            className="checkbox checkbox-sm mt-0.5 shrink-0"
                            checked={checked}
                            disabled={outOfStock}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleSuggestionSelection(product._id)}
                          />
                        ) : (
                          <Search size={14} className="mt-0.5 shrink-0 text-base-content/40" />
                        )}
                        <span className="flex-1 whitespace-normal break-words">
                          {highlightMatch(product.name, manualBarcode.trim())}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-right text-base-content/50">
                          {outOfStock ? (
                            <span className="font-medium text-error">Tugagan</span>
                          ) : (
                            <>
                              {product.price.toLocaleString()}
                              {unitSuffix(product.unit)}
                            </>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {suggestions.length > 1 && (
                <div className="flex items-center justify-between gap-2 border-t border-base-300 bg-base-200/50 px-3 py-2">
                  <span className="text-xs text-base-content/60">
                    {selectedSuggestionIds.size > 0
                      ? `${selectedSuggestionIds.size} ta tanlandi`
                      : 'Mahsulotlarni belgilang'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={selectedSuggestionIds.size === 0}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={confirmSelectedSuggestions}
                  >
                    Savdoga qo'shish
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <Button type="submit" variant="secondary">
          Qo'shish
        </Button>
      </form>
      {scanError && <p className="mb-3 text-sm text-error">{scanError}</p>}

      {!activeTicket ? (
        <div className="flex flex-1 items-center justify-center rounded-box border border-dashed border-base-300 text-base-content/40">
          Savdoni boshlash uchun shtrix-kod skanerlang
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-6 lg:flex-row">
          <div className="flex-1 overflow-x-auto rounded-box border border-base-300 bg-base-100">
            <table className="table">
              <thead>
                <tr>
                  <th>Mahsulot</th>
                  <th>Narxi</th>
                  <th>Miqdor</th>
                  <th>Jami</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {activeTicket.items.map((item, i) => (
                  <tr key={item.product} className="animate-fade-up" style={{ '--i': i }}>
                    <td className="font-medium">
                      {item.name}
                      {item.unit !== 'dona' && (
                        <span className="ml-1 text-xs text-base-content/40">({item.unit})</span>
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        {item.originalPrice != null && (
                          <span className="text-xs text-base-content/40 line-through">
                            {item.originalPrice.toLocaleString()}
                          </span>
                        )}
                        <input
                          type="text"
                          inputMode="decimal"
                          className="input input-bordered input-sm w-24"
                          value={priceDrafts[item.product] ?? item.price}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({ ...prev, [item.product]: e.target.value }))
                          }
                          onFocus={(e) => e.target.select()}
                          onBlur={() => commitPriceDraft(item.product)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.target.blur();
                            }
                          }}
                        />
                        {item.unit !== 'dona' && <span className="text-base-content/40">{unitSuffix(item.unit)}</span>}
                      </div>
                    </td>
                    <td>
                      <div className="join">
                        <button
                          className="btn btn-ghost btn-sm join-item"
                          onClick={() => changeQuantity(item.product, -stepFor(item.unit), item.unit)}
                        >
                          -
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          className="input input-bordered input-sm join-item w-16 text-center"
                          value={qtyDrafts[item.product] ?? item.quantity}
                          onChange={(e) =>
                            setQtyDrafts((prev) => ({ ...prev, [item.product]: e.target.value }))
                          }
                          onBlur={() => commitQuantityDraft(item.product, item.unit)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.target.blur();
                            }
                          }}
                        />
                        <button
                          className="btn btn-ghost btn-sm join-item"
                          onClick={() => changeQuantity(item.product, stepFor(item.unit), item.unit)}
                        >
                          +
                        </button>
                      </div>
                    </td>
                    <td className="font-medium">{item.lineTotal.toLocaleString()}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm text-error" onClick={() => removeLine(item.product)}>
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {activeTicket.items.length === 0 && (
              <div className="py-10 text-center text-base-content/50">Hali mahsulot skanerlanmagan.</div>
            )}
          </div>

          <div className="w-full shrink-0 rounded-box border border-base-300 bg-base-100 p-5 lg:w-72">
            <div className="mb-4 flex items-center justify-between">
              <span className="text-base-content/60">Jami</span>
              <span
                key={activeTicket.total}
                className="animate-pop font-heading text-2xl font-semibold text-gradient-brand"
              >
                {activeTicket.total.toLocaleString()} so'm
              </span>
            </div>
            <div className="mb-3">
              <span className="mb-1.5 block text-xs text-base-content/50">Mijoz ismi (ixtiyoriy)</span>
              <input
                type="text"
                className="input input-bordered input-sm w-full"
                placeholder="Masalan: Aziz aka"
                value={customerNameDraft}
                onChange={(e) => setCustomerNameDraft(e.target.value)}
              />
            </div>
            <div className="mb-3">
              <span className="mb-1.5 block text-xs text-base-content/50">To'lov turi</span>
              <div className="join w-full">
                {CASHIER_PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`btn btn-sm join-item flex-1 ${selectedPayment === m.value ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => selectPaymentMethod(m.value)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`btn btn-sm mt-1.5 w-full ${selectedPayment === 'mixed' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => selectPaymentMethod('mixed')}
              >
                Aralash to'lov
              </button>
              {selectedPayment === 'mixed' && (
                <div className="mt-2 flex flex-col gap-2 rounded-field border border-base-300 p-3">
                  {CASHIER_PAYMENT_METHODS.map((m) => {
                    const state = activeMixed[m.value];
                    return (
                      <div key={m.value} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="toggle toggle-sm toggle-primary"
                          checked={state.on}
                          onChange={() => toggleMixedMethod(m.value)}
                        />
                        <span className="w-16 text-sm">{m.label}</span>
                        {state.on && (
                          <input
                            type="text"
                            inputMode="decimal"
                            className="input input-bordered input-sm flex-1"
                            placeholder="Summa"
                            value={state.amount}
                            onChange={(e) => setMixedAmount(m.value, e.target.value)}
                            autoFocus
                          />
                        )}
                      </div>
                    );
                  })}
                  {canNasiya && (
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="toggle toggle-sm toggle-primary"
                        checked={activeMixed.nasiya.on}
                        onChange={() => toggleMixedMethod('nasiya')}
                      />
                      <span className="w-16 text-sm">Nasiya</span>
                      {activeMixed.nasiya.on && (
                        <>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="input input-bordered input-sm flex-1"
                            placeholder="Summa"
                            value={activeMixed.nasiya.amount}
                            onChange={(e) => setMixedAmount('nasiya', e.target.value)}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="btn btn-outline btn-sm shrink-0"
                            onClick={openMixedNasiyaPicker}
                          >
                            {activeMixed.nasiya.debtorName || 'Qarzdor'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  <div className={`text-xs ${mixedValid ? 'text-success' : 'text-base-content/50'}`}>
                    Kiritilgan: {mixedSum.toLocaleString()} / {activeTicket.total.toLocaleString()} so'm
                  </div>
                </div>
              )}
            </div>
            <Button
              className="mb-2 w-full"
              onClick={handleComplete}
              disabled={
                completing ||
                activeTicket.items.length === 0 ||
                !selectedPayment ||
                (selectedPayment === 'mixed' && !mixedValid)
              }
            >
              {completing ? 'Yakunlanmoqda...' : 'Savdoni yakunlash'}
            </Button>
            <button
              className="flex w-full items-center justify-center gap-1 rounded-field py-2 text-sm text-base-content/50 hover:text-error"
              onClick={handleCancelTicket}
            >
              <X size={14} /> Savdoni bekor qilish
            </button>
          </div>
        </div>
      )}

      {canNasiya && (
        <button
          type="button"
          onClick={openNasiyaPicker}
          disabled={!activeTicket || activeTicket.items.length === 0}
          className="fixed bottom-6 right-6 z-30 flex items-center gap-2 rounded-field px-4 py-3 text-sm font-medium text-primary-content shadow-[0_10px_30px_-8px_hsl(var(--primary-h)_var(--primary-s)_45%/0.55)] transition-all duration-200 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
          style={{ backgroundImage: 'var(--gradient-brand)' }}
        >
          <Wallet size={18} /> Nasiya
        </button>
      )}

      {nasiyaOpen && (
        <Modal
          title={nasiyaMode === 'mixed' ? 'Qarzdorni tanlash' : 'Nasiyaga sotish'}
          onClose={() => setNasiyaOpen(false)}
        >
          <div className="flex flex-col gap-3">
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-content/40" />
              <input
                className="input input-bordered w-full pl-9"
                placeholder="Ism bo'yicha qidirish..."
                value={nasiyaQuery}
                onChange={(e) => setNasiyaQuery(e.target.value)}
                autoFocus
              />
            </div>

            {!nasiyaAdding ? (
              <>
                <div className="flex max-h-72 flex-col gap-1 overflow-y-auto">
                  {nasiyaDebtors.map((d) => (
                    <button
                      key={d._id}
                      type="button"
                      disabled={nasiyaBusy}
                      onClick={() => handleNasiyaPick(d)}
                      className="flex items-center justify-between rounded-field px-3 py-2 text-left text-sm hover:bg-base-200 disabled:opacity-50"
                    >
                      <span className="font-medium">{d.name}</span>
                      {d.balance > 0 && (
                        <span className="text-xs text-base-content/50">{d.balance.toLocaleString()} so'm</span>
                      )}
                    </button>
                  ))}
                  {nasiyaDebtors.length === 0 && (
                    <div className="py-4 text-center text-sm text-base-content/40">Hech kim topilmadi</div>
                  )}
                </div>
                <button
                  type="button"
                  className="text-left text-sm text-primary hover:underline"
                  onClick={() => setNasiyaAdding(true)}
                >
                  + Yangi odam qo'shish
                </button>
              </>
            ) : (
              <form className="flex flex-col gap-3" onSubmit={handleNasiyaAdd}>
                <label className="block">
                  <span className="mb-1 block text-sm text-base-content/60">Ism</span>
                  <input className="input input-bordered w-full" name="name" required autoFocus />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm text-base-content/60">Telefon (ixtiyoriy)</span>
                  <input className="input input-bordered w-full" name="phone" />
                </label>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setNasiyaAdding(false)}>
                    Orqaga
                  </Button>
                  <Button type="submit" disabled={nasiyaBusy}>
                    {nasiyaBusy ? '...' : nasiyaMode === 'mixed' ? 'Saqlab tanlash' : 'Saqlab yakunlash'}
                  </Button>
                </div>
              </form>
            )}
            {nasiyaError && <p className="text-sm text-error">{nasiyaError}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
