import { useEffect, useState } from 'react';
import { Search, HandCoins, Banknote } from 'lucide-react';
import {
  createCashDebt,
  deleteCashDebt,
  getCashDebt,
  listCashDebts,
  recordCashDebtPayment,
} from '../api/cashDebts.api';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { Badge } from '../components/Badge';
import { StatTile } from '../components/StatTile';

const DIRECTION_LABEL = {
  lent: 'Berilgan',
  borrowed: 'Olingan',
};

function formatMoney(n) {
  return `${(n || 0).toLocaleString()} so'm`;
}

function formatDate(value) {
  return new Date(value).toLocaleString('uz-UZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function CashDebtsPage() {
  const [debts, setDebts] = useState([]);
  const [totals, setTotals] = useState({ totalLent: 0, totalBorrowed: 0 });
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('all'); // 'all' | 'lent' | 'borrowed'
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [openId, setOpenId] = useState(null);

  function reload() {
    setLoading(true);
    listCashDebts({ q: query, direction: tab === 'all' ? undefined : tab })
      .then((data) => {
        setDebts(data.debts);
        setTotals({ totalLent: data.totalLent, totalBorrowed: data.totalBorrowed });
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    const timer = setTimeout(reload, 200);
    return () => clearTimeout(timer);
  }, [query, tab]);

  async function handleAdd(e) {
    e.preventDefault();
    setAddError('');
    const form = new FormData(e.target);
    try {
      await createCashDebt({
        direction: form.get('direction'),
        personName: form.get('personName'),
        phone: form.get('phone'),
        amount: form.get('amount'),
        note: form.get('note'),
      });
      setAdding(false);
      reload();
    } catch (err) {
      setAddError(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Qarzlar"
        subtitle="Pul ko'rinishidagi qarzdorliklar (tovar nasiyasidan alohida)"
        action={<Button onClick={() => setAdding(true)}>+ Yangi qarz</Button>}
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatTile label="Berilgan qarzlar (bizga qaytarilishi kerak)" value={totals.totalLent} format={(n) => formatMoney(Math.round(n))} icon={HandCoins} accent />
        <StatTile label="Olingan qarzlar (biz qaytarishimiz kerak)" value={totals.totalBorrowed} format={(n) => formatMoney(Math.round(n))} icon={Banknote} />
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="join">
          <button className={`btn btn-sm join-item ${tab === 'all' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('all')}>
            Barchasi
          </button>
          <button className={`btn btn-sm join-item ${tab === 'lent' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('lent')}>
            Berilgan
          </button>
          <button className={`btn btn-sm join-item ${tab === 'borrowed' ? 'btn-primary' : 'btn-outline'}`} onClick={() => setTab('borrowed')}>
            Olingan
          </button>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-content/40" />
          <input
            className="input input-bordered w-full pl-9"
            placeholder="Ism bo'yicha qidirish..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {!loading && debts.length === 0 && (
        <div className="rounded-box border border-dashed border-base-300 py-10 text-center text-base-content/50">
          Hali qarz qo'shilmagan.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {debts.map((d, i) => (
          <button
            key={d._id}
            onClick={() => setOpenId(d._id)}
            className="animate-fade-up rounded-box border border-base-300 bg-base-100 p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
            style={{ '--i': i }}
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="font-medium">{d.personName}</span>
              <Badge tone={d.direction === 'lent' ? 'warning' : 'neutral'}>{formatMoney(d.balance)}</Badge>
            </div>
            <div className="text-xs text-base-content/50">{DIRECTION_LABEL[d.direction]} qarz</div>
            {d.phone && <div className="mt-1 text-sm text-base-content/60">{d.phone}</div>}
            {d.note && <div className="mt-1 text-xs text-base-content/40">{d.note}</div>}
          </button>
        ))}
      </div>

      {adding && (
        <Modal title="Yangi qarz" onClose={() => setAdding(false)}>
          <form className="flex flex-col gap-3" onSubmit={handleAdd}>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Yo'nalish</span>
              <select className="select select-bordered w-full" name="direction" defaultValue="lent" required>
                <option value="lent">Men berdim (qarz berildi)</option>
                <option value="borrowed">Men oldim (qarz olindi)</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Ism</span>
              <input className="input input-bordered w-full" name="personName" required autoFocus />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Telefon (ixtiyoriy)</span>
              <input className="input input-bordered w-full" name="phone" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Summa</span>
              <input className="input input-bordered w-full" name="amount" type="number" min="1" required />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm text-base-content/60">Izoh (ixtiyoriy)</span>
              <input className="input input-bordered w-full" name="note" />
            </label>
            {addError && <p className="text-sm text-error">{addError}</p>}
            <div className="mt-2 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setAdding(false)}>
                Bekor qilish
              </Button>
              <Button type="submit">Saqlash</Button>
            </div>
          </form>
        </Modal>
      )}

      {openId && <CashDebtDetail id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
}

function CashDebtDetail({ id, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [payError, setPayError] = useState('');
  const [paying, setPaying] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);

  function reload() {
    setLoading(true);
    getCashDebt(id)
      .then(setData)
      .finally(() => setLoading(false));
  }

  useEffect(reload, [id]);

  async function handleDelete() {
    setDeleteError('');
    if (!window.confirm("Bu qarz yozuvini o'chirishni tasdiqlaysizmi?")) return;
    setDeleting(true);
    try {
      await deleteCashDebt(id);
      onChanged();
      onClose();
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeleting(false);
    }
  }

  async function handlePay(e) {
    e.preventDefault();
    setPayError('');
    const form = new FormData(e.target);
    const amount = Number(form.get('amount'));
    setPaying(true);
    try {
      await recordCashDebtPayment(id, { amount, note: form.get('note') });
      e.target.reset();
      reload();
      onChanged();
    } catch (err) {
      setPayError(err.message);
    } finally {
      setPaying(false);
    }
  }

  const isLent = data?.debt?.direction === 'lent';

  return (
    <Modal title={data?.debt?.personName || '...'} onClose={onClose}>
      {loading || !data ? (
        <div className="py-6 text-center text-base-content/50">Yuklanmoqda...</div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between rounded-field bg-base-200 px-4 py-3">
            <span className="text-sm text-base-content/60">
              {isLent ? "Qaytarilishi kerak bo'lgan qarz" : "Qaytarishimiz kerak bo'lgan qarz"}
            </span>
            <span className="font-heading text-lg font-semibold text-gradient-brand">
              {formatMoney(data.debt.balance)}
            </span>
          </div>

          {data.debt.balance > 0 && (
            <form className="flex flex-col gap-2" onSubmit={handlePay}>
              <span className="text-sm text-base-content/60">
                {isLent ? "To'lov qabul qilish" : "Qarzni qaytarish"}
              </span>
              <div className="flex gap-2">
                <input
                  className="input input-bordered w-32"
                  name="amount"
                  type="number"
                  min="1"
                  max={data.debt.balance}
                  placeholder="Summa"
                  required
                />
                <input className="input input-bordered flex-1" name="note" placeholder="Izoh (ixtiyoriy)" />
                <Button type="submit" variant="secondary" disabled={paying}>
                  {paying ? '...' : "To'lash"}
                </Button>
              </div>
              {payError && <p className="text-sm text-error">{payError}</p>}
            </form>
          )}

          <div>
            <h3 className="mb-2 text-sm font-medium text-base-content/70">To'lovlar tarixi</h3>
            <div className="flex flex-col gap-2">
              {data.payments.map((p) => (
                <div key={p._id} className="flex items-center justify-between rounded-field border border-base-300 p-3 text-sm">
                  <span className="text-base-content/50">{formatDate(p.createdAt)}</span>
                  <span className="font-medium text-success">{formatMoney(p.amount)}</span>
                </div>
              ))}
              {data.payments.length === 0 && (
                <div className="py-4 text-center text-sm text-base-content/40">To'lovlar yo'q</div>
              )}
            </div>
          </div>

          <div className="border-t border-base-300 pt-4">
            {deleteError && <p className="mb-2 text-sm text-error">{deleteError}</p>}
            <Button variant="danger" onClick={handleDelete} disabled={deleting}>
              {deleting ? '...' : "Yozuvni o'chirish"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
