import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { DashboardData, TanqueHistoricoData, TanqueHistoricoLocal } from '../../shared/models';

/**
 * Aba de TESTE com a versão corrigida dos gráficos (revisão de 2026-12).
 * Somente leitura: usa os mesmos endpoints do Dashboard e do Histórico do Tanque
 * e não altera nenhum dado. As telas atuais continuam intactas até a aprovação.
 */

type Unidade = 'L' | 'R';

interface BarraMes {
  i: number;
  cx: number;
  slotX: number;
  slotW: number;
  pathA: string;
  pathB: string;
  rotuloMes: string;
  rotuloAno: string;
}

interface Tick { y: number; label: string; }

interface ProjecaoTanque {
  local: string;
  hoje: number;
  mediaDia: number;
  dias: number | null;
  comprarAte: string;
  critico: boolean;
  ticks: Tick[];
  pathReal: string;
  pathProj: string;
  hojeX: number;
  zeroX: number | null;
  rotuloZero: string;
  rotuloInicio: string;
  rotuloFim: string;
  segurancaY: number;
}

const COR_COMPRADO = '#257de0';
const COR_VENDIDO = '#f47230';
const COR_PAGO = '#0aac23';
const COR_PENDENTE = '#fbb315';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

const nfInteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nfUmaCasa = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const nfMoeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const nfMoedaInteira = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

// Geometria do gráfico de barras (viewBox 640 × 280)
const B = { x0: 64, x1: 630, topo: 16, base: 230, larguraBarra: 14, folga: 2 };
// Geometria do gráfico de estoque (viewBox 560 × 220)
const E = { x0: 60, x1: 550, topo: 10, base: 180, diasHistorico: 30, diasFuturos: 10, diasMedia: 14, diasSeguranca: 2 };

@Component({
  selector: 'app-novos-graficos',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <div class="aviso" role="note">
        <strong>TESTE</strong> — prévia dos gráficos corrigidos com dados reais. Somente leitura: nada aqui altera abastecimentos, notas ou baixas.
      </div>

      <header class="cabecalho">
        <div>
          <h1>Novos gráficos <span class="tag">TESTE</span></h1>
          <p>Mesmos dados do Dashboard e do Histórico do Tanque, com escala, formato brasileiro e cores corrigidos.</p>
        </div>
        <button type="button" class="btn-sec" (click)="carregar()" [disabled]="carregando()">Atualizar</button>
      </header>

      @if (erro()) {
        <div class="erro" role="alert">{{ erro() }}</div>
      }

      @if (carregando() && !dashboard()) {
        <div class="carregando">Carregando dados…</div>
      }

      @if (dashboard()) {
        <!-- ===== Comprado × Vendido ===== -->
        <section class="card">
          <div class="card-topo">
            <h2>Comprado × Vendido — últimos 12 meses</h2>
            <div class="segmento" role="group" aria-label="Unidade">
              <button type="button" [class.ativo]="unidade() === 'L'" (click)="unidade.set('L')">Litros</button>
              <button type="button" [class.ativo]="unidade() === 'R'" (click)="unidade.set('R')" [disabled]="!temValores()">R$</button>
            </div>
          </div>
          <div class="legenda">
            <span><i [style.background]="corComprado"></i>Comprado (notas de entrada)</span>
            <span><i [style.background]="corVendido"></i>Vendido (abastecimentos)</span>
            @if (mesSelecionado() !== null) {
              <button type="button" class="link" (click)="mesSelecionado.set(null)">Limpar seleção</button>
            }
          </div>

          @if (barras().length === 0) {
            <div class="vazio">Sem dados nos últimos 12 meses.</div>
          } @else {
            <div class="grafico">
              <svg class="chart" viewBox="0 0 640 280" role="img" aria-label="Litros ou valores comprados e vendidos por mês">
                @for (t of ticksBarras(); track $index) {
                  <line [attr.x1]="64" [attr.x2]="630" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
                  <text [attr.x]="58" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
                }
                @for (b of barras(); track b.i) {
                  <rect [attr.x]="b.slotX" y="16" [attr.width]="b.slotW" height="214"
                        [attr.fill]="destaque() === b.i ? '#f1f5fb' : 'transparent'" />
                  <path [attr.d]="b.pathA" [attr.fill]="corComprado" [attr.opacity]="opacidade(b.i)" />
                  <path [attr.d]="b.pathB" [attr.fill]="corVendido" [attr.opacity]="opacidade(b.i)" />
                  <text [attr.x]="b.cx" y="248" text-anchor="middle" class="eixo">{{ b.rotuloMes }}</text>
                  <text [attr.x]="b.cx" y="263" text-anchor="middle" class="eixo-ano">{{ b.rotuloAno }}</text>
                }
                <line x1="64" x2="630" y1="230" y2="230" class="base" />
                @for (b of barras(); track b.i) {
                  <rect [attr.x]="b.slotX" y="16" [attr.width]="b.slotW" height="250" fill="transparent" class="alvo"
                        (mouseenter)="hover.set(b.i)" (mouseleave)="hover.set(null)" (click)="alternarMes(b.i)">
                    <title>{{ tituloMes(b.i) }}</title>
                  </rect>
                }
              </svg>
              @if (tooltip(); as tip) {
                <div class="tooltip" [style.left.%]="tip.esquerdaPct">
                  <strong>{{ tip.titulo }}</strong>
                  <span><i [style.background]="corComprado"></i>Comprado: <b>{{ tip.comprado }}</b></span>
                  <span><i [style.background]="corVendido"></i>Vendido: <b>{{ tip.vendido }}</b></span>
                  <span class="sec">Diferença: {{ tip.diferenca }}</span>
                </div>
              }
            </div>
          }

          <details>
            <summary>Ver tabela dos 12 meses</summary>
            <div class="tabela-wrap">
              <table>
                <thead><tr><th>Mês</th><th>Comprado</th><th>Vendido</th><th>Diferença</th></tr></thead>
                <tbody>
                  @for (l of linhasTabela(); track l.mes) {
                    <tr><td>{{ l.mes }}</td><td>{{ l.comprado }}</td><td>{{ l.vendido }}</td><td>{{ l.diferenca }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </details>
        </section>

        <!-- ===== Pago × Pendente ===== -->
        <section class="card">
          <h2>Situação dos abastecimentos {{ tituloPeriodoRosca() }}</h2>
          @if (rosca(); as r) {
            <div class="rosca-linha">
              <svg class="rosca" viewBox="0 0 120 120" width="140" height="140" role="img" [attr.aria-label]="r.aria">
                <circle cx="60" cy="60" r="44" fill="none" stroke="#eceef1" stroke-width="20" />
                <circle cx="60" cy="60" r="44" fill="none" [attr.stroke]="corPago" stroke-width="20"
                        [attr.stroke-dasharray]="r.dashPago" transform="rotate(-90 60 60)" />
                <circle cx="60" cy="60" r="44" fill="none" [attr.stroke]="corPendente" stroke-width="20"
                        [attr.stroke-dasharray]="r.dashPendente" [attr.stroke-dashoffset]="r.offsetPendente" transform="rotate(-90 60 60)" />
                <text x="60" y="58" text-anchor="middle" class="rosca-pct">{{ r.pctPago }}</text>
                <text x="60" y="75" text-anchor="middle" class="rosca-sub">pago</text>
              </svg>
              <div class="rosca-legenda">
                <div><span class="ic" [style.background]="corPago" aria-hidden="true">✓</span>Pago: <b>{{ r.pago }}</b> ({{ r.pctPago }})</div>
                <div><span class="ic escuro" [style.background]="corPendente" aria-hidden="true">◷</span>Pendente: <b>{{ r.pendente }}</b> ({{ r.pctPendente }})</div>
                <p class="sec">Cor fixa por situação: verde é sempre Pago e amarelo é sempre Pendente.</p>
              </div>
            </div>
          } @else {
            <div class="vazio">Sem dados de situação para {{ unidade() === 'L' ? 'litros' : 'valores' }}.</div>
          }
        </section>
      }

      <!-- ===== Previsão de estoque ===== -->
      @if (projecoes().length) {
        <section class="estoque">
          <h2>Previsão de estoque <span class="tag">nova</span></h2>
          <p class="sec">Média de saída dos últimos {{ diasMedia }} dias projetada para frente. Substitui o alerta fixo de 2.000 L.</p>
          <div class="estoque-grid">
            @for (p of projecoes(); track p.local) {
              <div class="card">
                <div class="card-topo">
                  <h3>Tanque {{ p.local }}</h3>
                  <span class="selo" [class.critico]="p.critico">{{ p.critico ? '● Comprar agora' : '✓ Estoque ok' }}</span>
                </div>
                <div class="kpis">
                  <div><small>Estoque hoje</small><b>{{ litros(p.hoje) }}</b></div>
                  <div><small>Saída média</small><b>{{ litros(p.mediaDia) }}/dia</b></div>
                  <div><small>Esvazia em</small><b>{{ p.dias === null ? '—' : diasTexto(p.dias) }}</b></div>
                  <div><small>Comprar até</small><b>{{ p.comprarAte }}</b></div>
                </div>
                <div class="legenda">
                  <span><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" [attr.stroke]="corComprado" stroke-width="2" /></svg>Estoque real</span>
                  <span><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" [attr.stroke]="corComprado" stroke-width="2" stroke-dasharray="4 3" /></svg>Projeção</span>
                  <span><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="#9aa0a8" stroke-dasharray="2 2" /></svg>Segurança ({{ diasSeguranca }} dias)</span>
                </div>
                <svg class="chart" viewBox="0 0 560 220" role="img" [attr.aria-label]="'Estoque do tanque ' + p.local + ' e projeção'">
                  @for (t of p.ticks; track $index) {
                    <line x1="60" x2="550" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
                    <text x="54" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
                  }
                  <rect [attr.x]="p.hojeX" y="10" [attr.width]="550 - p.hojeX" height="170" fill="#f6f8fb" />
                  <line x1="60" x2="550" [attr.y1]="p.segurancaY" [attr.y2]="p.segurancaY" stroke="#9aa0a8" stroke-dasharray="2 2" />
                  <path [attr.d]="p.pathReal" fill="none" [attr.stroke]="corComprado" stroke-width="2" stroke-linejoin="round" />
                  <path [attr.d]="p.pathProj" fill="none" [attr.stroke]="corComprado" stroke-width="2" stroke-dasharray="5 4" />
                  <line [attr.x1]="p.hojeX" [attr.x2]="p.hojeX" y1="10" y2="180" stroke="#9aa0a8" />
                  <text [attr.x]="p.hojeX" y="196" text-anchor="middle" class="eixo forte">hoje</text>
                  @if (p.zeroX !== null) {
                    <circle [attr.cx]="p.zeroX" cy="180" r="5" fill="#dc3c3d" stroke="#fff" stroke-width="2" />
                    <text [attr.x]="p.zeroX - 8" y="170" text-anchor="end" class="eixo forte">{{ p.rotuloZero }}</text>
                  }
                  <text x="60" y="214" class="eixo">{{ p.rotuloInicio }}</text>
                  <text x="550" y="214" text-anchor="end" class="eixo">{{ p.rotuloFim }}</text>
                </svg>
              </div>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .page { padding: 24px; max-width: 1320px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; color: #191919; }
    .aviso { background: #fef3d6; color: #4d3500; border: 1px solid #f5d27a; border-radius: 10px; padding: 10px 14px; font-size: 14px; }
    .cabecalho { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 26px; font-weight: 700; }
    h2 { margin: 0; font-size: 18px; font-weight: 600; }
    h3 { margin: 0; font-size: 16px; font-weight: 600; }
    .cabecalho p, .sec { margin: 4px 0 0; color: #555; font-size: 14px; }
    .tag { font-size: 11px; font-weight: 700; background: #e8f0fb; color: #0e3d7e; padding: 3px 8px; border-radius: 999px; vertical-align: middle; }
    .card { background: #fff; border: 1px solid #e3e5e8; border-radius: 12px; padding: 18px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .card-topo { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .segmento { display: flex; border: 1px solid #cfd3d8; border-radius: 8px; overflow: hidden; }
    .segmento button { border: 0; background: #fff; padding: 8px 16px; min-height: 36px; cursor: pointer; font: inherit; color: #191919; }
    .segmento button.ativo { background: #191919; color: #fff; font-weight: 600; }
    .segmento button:disabled { color: #9aa0a8; cursor: not-allowed; }
    .btn-sec { border: 1px solid #cfd3d8; background: #fff; border-radius: 8px; padding: 8px 16px; min-height: 40px; cursor: pointer; font: inherit; }
    .legenda { display: flex; gap: 18px; flex-wrap: wrap; align-items: center; font-size: 13px; color: #333; }
    .legenda span { display: inline-flex; gap: 6px; align-items: center; }
    .legenda i, .tooltip i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; }
    .link { border: 0; background: none; color: #1b64be; cursor: pointer; font: inherit; text-decoration: underline; padding: 0; }
    .grafico { position: relative; }
    svg.chart { width: 100%; height: auto; display: block; }
    svg.rosca { width: 140px; height: 140px; flex: 0 0 140px; }
    .grade { stroke: #eceef1; stroke-width: 1; }
    .base { stroke: #9aa0a8; stroke-width: 1; }
    .eixo { font-size: 11px; fill: #555; }
    .eixo-ano { font-size: 10px; fill: #888; }
    .forte { fill: #191919; font-weight: 600; }
    .alvo { cursor: pointer; }
    .tooltip { position: absolute; top: 8px; transform: translateX(-50%); background: #fff; border: 1px solid #d6d9de; border-radius: 8px; padding: 10px 12px; font-size: 13px; box-shadow: 0 4px 14px rgba(0,0,0,.08); pointer-events: none; min-width: 200px; display: flex; flex-direction: column; gap: 3px; }
    .tooltip span { display: flex; gap: 8px; align-items: center; }
    .vazio, .carregando { padding: 24px; text-align: center; color: #555; }
    .erro { background: #fde8e8; color: #8f1d1d; border-radius: 10px; padding: 10px 14px; }
    details summary { cursor: pointer; color: #1b64be; font-weight: 500; font-size: 14px; }
    .tabela-wrap { overflow-x: auto; margin-top: 8px; }
    table { border-collapse: collapse; width: 100%; font-size: 13px; }
    th, td { padding: 6px 8px; border-bottom: 1px solid #f0f1f3; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    th { color: #555; font-weight: 600; border-bottom-color: #e3e5e8; }
    .rosca-linha { display: flex; gap: 24px; align-items: center; flex-wrap: wrap; }
    .rosca-pct { font-size: 17px; font-weight: 700; fill: #191919; }
    .rosca-sub { font-size: 10px; fill: #555; }
    .rosca-legenda { display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
    .rosca-legenda > div { display: flex; gap: 8px; align-items: center; }
    .ic { display: inline-flex; width: 18px; height: 18px; border-radius: 999px; color: #fff; font-size: 11px; align-items: center; justify-content: center; }
    .ic.escuro { color: #191919; }
    .estoque { display: flex; flex-direction: column; gap: 8px; }
    .estoque-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 16px; margin-top: 8px; }
    .selo { font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: #e3f4e6; color: #0b6b1d; }
    .selo.critico { background: #fde8e8; color: #8f1d1d; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 10px; }
    .kpis div { display: flex; flex-direction: column; gap: 2px; }
    .kpis small { color: #555; font-size: 12px; }
    .kpis b { font-size: 18px; }
  `],
})
export class NovosGraficosComponent implements OnInit {
  private api = inject(ApiService);

  readonly corComprado = COR_COMPRADO;
  readonly corVendido = COR_VENDIDO;
  readonly corPago = COR_PAGO;
  readonly corPendente = COR_PENDENTE;
  readonly diasMedia = E.diasMedia;
  readonly diasSeguranca = E.diasSeguranca;

  carregando = signal(false);
  erro = signal<string | null>(null);
  dashboard = signal<DashboardData | null>(null);
  historico = signal<TanqueHistoricoData | null>(null);
  unidade = signal<Unidade>('L');
  hover = signal<number | null>(null);
  mesSelecionado = signal<number | null>(null);

  /** Mês em destaque: o que está sob o mouse, senão o selecionado. */
  destaque = computed(() => this.hover() ?? this.mesSelecionado());

  private meses = computed(() => {
    const lista = this.dashboard()?.comparativo_12_meses ?? [];
    return [...lista].sort((a, b) => String(a.mes_ref).localeCompare(String(b.mes_ref)));
  });

  temValores = computed(() => this.meses().some(m => m.comprado_valor != null || m.vendido_valor != null));

  private series = computed(() => {
    const emReais = this.unidade() === 'R';
    return this.meses().map(m => ({
      ref: String(m.mes_ref ?? ''),
      comprado: Number((emReais ? m.comprado_valor : m.comprado_litros) ?? 0),
      vendido: Number((emReais ? m.vendido_valor : m.vendido_litros) ?? 0),
    }));
  });

  /** Escala SEMPRE sobre os 12 meses — selecionar um mês não muda o eixo. */
  private escala = computed(() => {
    const max = Math.max(0, ...this.series().flatMap(s => [s.comprado, s.vendido]));
    return escalaRedonda(max, 4);
  });

  ticksBarras = computed<Tick[]>(() => {
    const { topo, passo } = this.escala();
    const ticks: Tick[] = [];
    for (let v = 0; v <= topo + passo / 2; v += passo) {
      ticks.push({ y: B.base - (v / topo) * (B.base - B.topo), label: this.rotuloEixo(v) });
    }
    return ticks;
  });

  barras = computed<BarraMes[]>(() => {
    const serie = this.series();
    if (!serie.length) return [];
    const { topo } = this.escala();
    const slot = (B.x1 - B.x0) / serie.length;
    const altura = (v: number) => (Math.max(0, v) / topo) * (B.base - B.topo);
    return serie.map((s, i) => {
      const cx = B.x0 + slot * i + slot / 2;
      const [ano, mes] = s.ref.split('-');
      const anoAnterior = i > 0 ? serie[i - 1].ref.split('-')[0] : null;
      return {
        i,
        cx,
        slotX: B.x0 + slot * i,
        slotW: slot,
        pathA: barraArredondada(cx - B.larguraBarra - B.folga / 2, altura(s.comprado)),
        pathB: barraArredondada(cx + B.folga / 2, altura(s.vendido)),
        rotuloMes: MESES[Number(mes) - 1] ?? s.ref,
        rotuloAno: i === 0 || ano !== anoAnterior ? ano : '',
      };
    });
  });

  tooltip = computed(() => {
    const i = this.destaque();
    const serie = this.series();
    if (i === null || !serie[i]) return null;
    const s = serie[i];
    const slot = (B.x1 - B.x0) / serie.length;
    const centroPct = ((B.x0 + slot * i + slot / 2) / 640) * 100;
    const dif = s.comprado - s.vendido;
    return {
      esquerdaPct: Math.min(80, Math.max(20, centroPct)),
      titulo: this.nomeMes(s.ref),
      comprado: this.formatar(s.comprado),
      vendido: this.formatar(s.vendido),
      diferenca: (dif >= 0 ? '+' : '−') + this.formatar(Math.abs(dif)),
    };
  });

  linhasTabela = computed(() => this.series().map(s => {
    const dif = s.comprado - s.vendido;
    return {
      mes: this.nomeMes(s.ref),
      comprado: this.formatar(s.comprado),
      vendido: this.formatar(s.vendido),
      diferenca: (dif >= 0 ? '+' : '−') + this.formatar(Math.abs(dif)),
    };
  }));

  /** Pago × Pendente: do mês selecionado (comparativo) ou do status_resumo geral. Cor por situação, nunca por posição. */
  rosca = computed(() => {
    const d = this.dashboard();
    if (!d) return null;
    const emReais = this.unidade() === 'R';
    const sel = this.mesSelecionado();
    let pago: number | null = null;
    let pendente: number | null = null;

    if (sel !== null) {
      const m = this.meses()[sel];
      if (m) {
        pago = (emReais ? m.vendido_valor_pago : m.vendido_litros_pago) ?? null;
        pendente = (emReais ? m.vendido_valor_pendente : m.vendido_litros_pendente) ?? null;
      }
    } else {
      const porStatus = (nome: string) => d.status_resumo?.find(s => String(s.status).toLowerCase() === nome);
      const p = porStatus('pago');
      const n = porStatus('pendente');
      pago = (emReais ? p?.valor_total : p?.litros_total) ?? null;
      pendente = (emReais ? n?.valor_total : n?.litros_total) ?? null;
    }

    // Sem dado por situação nessa unidade: não inventa (o gráfico antigo jogava tudo em "Pendente").
    if (pago === null && pendente === null) return null;
    const vPago = Number(pago ?? 0);
    const vPend = Number(pendente ?? 0);
    const total = vPago + vPend;
    if (total <= 0) return null;

    const C = 2 * Math.PI * 44;
    const fPago = vPago / total;
    const respiro = fPago > 0 && fPago < 1 ? 2 : 0;
    const pct = (f: number) => nfUmaCasa.format(f * 100) + '%';
    return {
      pago: this.formatar(vPago),
      pendente: this.formatar(vPend),
      pctPago: pct(fPago),
      pctPendente: pct(1 - fPago),
      dashPago: `${Math.max(0, C * fPago - respiro)} ${C}`,
      dashPendente: `${Math.max(0, C * (1 - fPago) - respiro)} ${C}`,
      offsetPendente: `${-C * fPago}`,
      aria: `Pago ${pct(fPago)}, pendente ${pct(1 - fPago)}`,
    };
  });

  tituloPeriodoRosca = computed(() => {
    const sel = this.mesSelecionado();
    const m = sel !== null ? this.meses()[sel] : null;
    return m ? `— ${this.nomeMes(String(m.mes_ref))}` : '— período do Dashboard';
  });

  projecoes = computed<ProjecaoTanque[]>(() =>
    (this.historico()?.locais ?? []).map(l => this.projetar(l)),
  );

  ngOnInit(): void {
    this.carregar();
  }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    const fim = new Date();
    const inicio = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate() - E.diasHistorico);
    forkJoin({
      dashboard: this.api.getDashboard(),
      historico: this.api.getTanqueHistoricoPrivado({ data_inicio: isoLocal(inicio), data_fim: isoLocal(fim) }),
    }).subscribe({
      next: ({ dashboard, historico }) => {
        this.dashboard.set(dashboard);
        this.historico.set(historico);
        if (!this.temValores()) this.unidade.set('L');
        this.carregando.set(false);
      },
      error: () => {
        this.erro.set('Não foi possível carregar os dados. Tente atualizar.');
        this.carregando.set(false);
      },
    });
  }

  alternarMes(i: number): void {
    this.mesSelecionado.update(atual => (atual === i ? null : i));
  }

  opacidade(i: number): number {
    const d = this.destaque();
    return d === null || d === i ? 1 : 0.35;
  }

  tituloMes(i: number): string {
    const s = this.series()[i];
    return s ? `${this.nomeMes(s.ref)}: comprado ${this.formatar(s.comprado)}, vendido ${this.formatar(s.vendido)}` : '';
  }

  litros(v: number): string {
    return `${nfInteiro.format(Math.round(v))} L`;
  }

  diasTexto(d: number): string {
    return d > 60 ? 'mais de 60 dias' : `${nfUmaCasa.format(d)} dias`;
  }

  private formatar(v: number): string {
    return this.unidade() === 'R' ? nfMoeda.format(v) : this.litros(v);
  }

  private rotuloEixo(v: number): string {
    if (v === 0) return '0';
    const prefixo = this.unidade() === 'R' ? 'R$ ' : '';
    if (v >= 1e6) return `${prefixo}${nfUmaCasa.format(v / 1e6)} mi`;
    if (v >= 1e3) return `${prefixo}${nfUmaCasa.format(v / 1e3)} mil`;
    return this.unidade() === 'R' ? nfMoedaInteira.format(v) : nfInteiro.format(v);
  }

  private nomeMes(ref: string): string {
    const [ano, mes] = ref.split('-');
    const nome = MESES[Number(mes) - 1];
    return nome ? `${nome}/${ano}` : ref;
  }

  private projetar(l: TanqueHistoricoLocal): ProjecaoTanque {
    const pontos = [...(l.pontos ?? [])].sort((a, b) => String(a.data).localeCompare(String(b.data)));
    const hoje = Number(l.saldo_final_litros ?? pontos.at(-1)?.saldo_litros ?? 0);
    const recentes = pontos.slice(-E.diasMedia);
    const mediaDia = recentes.length
      ? recentes.reduce((s, p) => s + Number(p.saida_litros ?? 0), 0) / recentes.length
      : 0;
    const dias = mediaDia > 0 ? Math.max(0, hoje) / mediaDia : null;

    const nHist = Math.max(1, pontos.length - 1);
    const horizonte = nHist + E.diasFuturos;
    const sx = (d: number) => E.x0 + (d / horizonte) * (E.x1 - E.x0);
    const maxY = Math.max(1, hoje, ...pontos.map(p => Number(p.saldo_litros ?? 0)));
    const { topo, passo } = escalaRedonda(maxY, 4);
    const sy = (v: number) => E.base - (Math.max(0, v) / topo) * (E.base - E.topo);

    // Linha reta entre os pontos diários (sem curva suavizada, que inventava valores abaixo de zero).
    const pathReal = pontos.map((p, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(Number(p.saldo_litros ?? 0)).toFixed(1)}`).join('');
    const hojeX = sx(nHist);
    let pathProj = '';
    let zeroX: number | null = null;
    if (dias !== null) {
      const diasVisiveis = Math.min(dias, E.diasFuturos);
      const fimV = hoje - mediaDia * diasVisiveis;
      pathProj = `M${hojeX.toFixed(1)},${sy(hoje).toFixed(1)}L${sx(nHist + diasVisiveis).toFixed(1)},${sy(fimV).toFixed(1)}`;
      if (dias <= E.diasFuturos) zeroX = sx(nHist + dias);
    }

    const ticks: Tick[] = [];
    for (let v = 0; v <= topo + passo / 2; v += passo) {
      ticks.push({ y: sy(v), label: v === 0 ? '0' : v >= 1000 ? `${nfUmaCasa.format(v / 1000)} mil L` : `${nfInteiro.format(v)} L` });
    }

    const hojeData = new Date();
    const somarDias = (n: number) => {
      const d = new Date(hojeData.getFullYear(), hojeData.getMonth(), hojeData.getDate() + Math.floor(n));
      return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    const primeiro = pontos[0]?.data ? String(pontos[0].data).slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '';

    return {
      local: l.local,
      hoje,
      mediaDia,
      dias,
      comprarAte: dias === null ? '—' : dias <= E.diasSeguranca ? 'hoje' : somarDias(dias - E.diasSeguranca),
      critico: dias !== null && dias <= E.diasSeguranca + 3,
      ticks,
      pathReal,
      pathProj,
      hojeX,
      zeroX,
      rotuloZero: dias !== null ? `vazio em ${somarDias(dias)}` : '',
      rotuloInicio: primeiro,
      rotuloFim: somarDias(E.diasFuturos),
      segurancaY: sy(mediaDia * E.diasSeguranca),
    };
  }
}

/** Topo e passo "redondos" (1, 2, 2,5, 5 × 10^n) para o eixo. */
function escalaRedonda(max: number, divisoes: number): { topo: number; passo: number } {
  if (!(max > 0)) return { topo: 1, passo: 0.25 };
  const bruto = max / divisoes;
  const mag = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 2, 2.5, 5, 10].map(m => m * mag).find(p => p >= bruto) ?? 10 * mag;
  return { topo: passo * Math.ceil(max / passo), passo };
}

/** Barra com topo arredondado (4px) e base reta no eixo. */
function barraArredondada(x: number, h: number): string {
  if (!(h > 0)) return '';
  const r = Math.min(4, h, B.larguraBarra / 2);
  const y = B.base - h;
  const w = B.larguraBarra;
  return `M${x},${B.base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${B.base}Z`;
}

/** Data local AAAA-MM-DD (toISOString usaria UTC e viraria o dia após 21h). */
function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
