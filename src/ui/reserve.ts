/**
 * 청음 세션 데모 예약. 100% 로컬 처리: fetch·XHR·쿠키·스토리지 사용 0.
 * 제출하면 브라우저 안에서 예약 번호를 만들고 확인 카드를 보여 준다.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function reservationId(now: Date): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let tail = '';
  for (const b of bytes) tail += ALPHABET[b % ALPHABET.length];
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `M01-${mm}${dd}-${tail}`;
}

export class ReservationDemo {
  reservation: string | null = null;

  constructor(
    private readonly form: HTMLFormElement,
    private readonly confirm: HTMLElement,
    private readonly finishName: () => string,
    private readonly onChange: (id: string | null) => void,
  ) {
    form.addEventListener('submit', this.onSubmit);
    form.addEventListener('input', this.onInput);
    confirm.querySelector<HTMLButtonElement>('[data-reserve-reset]')?.addEventListener('click', this.reset);
  }

  private field(name: string): HTMLInputElement | null {
    return this.form.querySelector<HTMLInputElement>(`[name="${name}"]`);
  }

  private setError(input: HTMLInputElement, message: string | null): void {
    const id = input.getAttribute('aria-describedby')?.split(' ').find((x) => x.endsWith('-error'));
    const box = id ? document.getElementById(id) : null;
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    input.closest('.field')?.classList.toggle('is-invalid', !!message);
    if (box) box.textContent = message ?? '';
  }

  private validate(): boolean {
    const name = this.field('name');
    const email = this.field('email');
    let ok = true;
    let first: HTMLInputElement | null = null;
    if (name) {
      const v = name.value.trim();
      const msg = v.length === 0 ? '성함을 입력해 주세요.' : v.length > 40 ? '40자 이내로 입력해 주세요.' : null;
      this.setError(name, msg);
      if (msg) {
        ok = false;
        first ??= name;
      }
    }
    if (email) {
      const v = email.value.trim();
      const msg = v.length === 0 ? '이메일을 입력해 주세요.' : !EMAIL.test(v) ? '이메일 형식을 확인해 주세요. 예: name@example.com' : null;
      this.setError(email, msg);
      if (msg) {
        ok = false;
        first ??= email;
      }
    }
    first?.focus();
    return ok;
  }

  private readonly onInput = (e: Event): void => {
    const t = e.target as HTMLInputElement;
    if (t.getAttribute('aria-invalid') === 'true') this.setError(t, null);
  };

  private readonly onSubmit = (e: SubmitEvent): void => {
    e.preventDefault();
    // 중복 발급 방지: 확인 카드가 떠 있는 동안에는 [다시 예약하기]로만 새 예약을 시작할 수 있다
    if (this.reservation !== null || this.form.hidden) return;
    if (!this.validate()) return;
    const now = new Date();
    const id = reservationId(now);
    this.reservation = id;
    const data = new FormData(this.form);
    const session = this.form.querySelector<HTMLInputElement>('input[name="session"]:checked');
    const sessionLabel = session?.closest('label')?.querySelector('[data-session-label]')?.textContent ?? '';
    const fill = (k: string, v: string) => {
      const el = this.confirm.querySelector(`[data-confirm="${k}"]`);
      if (el) el.textContent = v;
    };
    fill('id', id);
    fill('name', String(data.get('name') ?? '').trim());
    fill('session', sessionLabel);
    fill('finish', this.finishName());
    this.form.hidden = true;
    this.confirm.hidden = false;
    this.confirm.focus();
    this.onChange(id);
  };

  /** 마감이 바뀌면 확인 카드의 마감 표기도 갱신 */
  refreshFinish(): void {
    const el = this.confirm.querySelector('[data-confirm="finish"]');
    if (el && !this.confirm.hidden) el.textContent = this.finishName();
  }

  private readonly reset = (): void => {
    this.reservation = null;
    this.form.reset();
    this.form.querySelectorAll<HTMLInputElement>('input').forEach((i) => i.setAttribute('aria-invalid', 'false'));
    this.form.querySelectorAll('.field').forEach((f) => f.classList.remove('is-invalid'));
    this.confirm.hidden = true;
    this.form.hidden = false;
    this.field('name')?.focus();
    this.onChange(null);
  };
}
