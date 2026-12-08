'use client';

import { useRef, useState } from 'react';

interface Props {
  value: string;
  onChange: (value: string) => void;
  max?: string;
  className: string;
}

export default function BillDateTime({ value, onChange, max, className }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState('');
  const [hour, setHour] = useState('00');
  const [minute, setMinute] = useState('00');
  const draft = day + 'T' + hour + ':' + minute;
  const tooLate = Boolean(max && draft > max);

  function open() {
    const [date, time] = value.split('T');
    const [hh, mm] = (time || '00:00').split(':');
    setDay(date);
    setHour(hh);
    setMinute(mm);
    dialog.current?.showModal();
  }

  function options(count: number) {
    return Array.from({ length: count }, (_, n) => {
      const number = String(n).padStart(2, '0');
      return <option key={number}>{number}</option>;
    });
  }

  return <>
    <button type="button" aria-label="Change order date and time" className={className} onClick={open}>
      {value ? new Date(value).toLocaleString('en-IN', {dateStyle:'medium', timeStyle:'short'}) : 'Choose date and time'}
    </button>
    <dialog ref={dialog} className="bill-date-dialog" aria-label="Order date and time">
      <h3>Order date and time</h3>
      <label>Date<input type="date" value={day} max={max?.split('T')[0]} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} onChange={e => setDay(e.target.value)} /></label>
      <div className="bill-time-fields">
        <label>Hour (24h)<select value={hour} onChange={e => setHour(e.target.value)}>{options(24)}</select></label>
        <label>Minute<select value={minute} onChange={e => setMinute(e.target.value)}>{options(60)}</select></label>
      </div>
      {tooLate && <p role="status">Choose the current time or an earlier time.</p>}
      <div className="bill-time-actions">
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" disabled={!day || tooLate} onClick={() => { onChange(draft); dialog.current?.close(); }}>OK</button>
      </div>
    </dialog>
  </>;
}
