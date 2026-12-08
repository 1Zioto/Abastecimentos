import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { AuthService } from '../../core/services/auth.service';
import { DashboardData, TanqueHistoricoData, TanqueHistoricoLocal } from '../../shared/models';

/**
 * Aba de TESTE com a versão nova dos gráficos (revisão de 2026-12).
 * Somente leitura: usa os mesmos endpoints do Dashboard e do Histórico do Tanque
 * e não altera nenhum dado. As telas atuais continuam intactas até a aprovação.
 */

type Unidade = 'L' | 'R';
interface Tick { y: number; label: string; }

// Paleta validada (CVD/contraste) — cor fixa por entidade, nunca por posição.
const COR = {
  comprado: '#2563EB',
  vendido: '#E0A100',
  resultado: '#0D9488',
  negativo: '#DC2626',
  pago: '#16A34A',
  pendente: '#F97316',
};

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nfInt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const nfBRL0 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

// Geometrias (viewBox)
const BAR = { w: 760, h: 300, x0: 64, x1: 748, topo: 18, base: 248, larg: 16, folga: 3 };
const RES = { w: 560, h: 250, x0: 64, x1: 548, topo: 16, base: 210 };
const PRE = { w: 560, h: 250, x0: 56, x1: 548, topo: 16, base: 210 };
const EST = { w: 560, h: 220, x0: 60, x1: 550, topo: 10, base: 180, diasHist: 30, diasFut: 10, diasMedia: 14, diasSeg: 2 };

@Component({
  selector: 'app-novos-graficos',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="page">

    <!-- ================= HERO ================= -->
    <section class="hero">
      <div class="hero-topo">
        <div>
          <div class="hero-eyebrow"><span class="chip-teste">TESTE</span> Somente leitura · {{ filial() }}</div>
          <h1>Painel de combustível</h1>
          <p>Últimos 12 meses · {{ periodoTexto() }}</p>
        </div>
        <div class="hero-acoes">
          <div class="seg" role="group" aria-label="Unidade">
            <button type="button" [class.on]="unidade() === 'L'" (click)="unidade.set('L')">Litros</button>
            <button type="button" [class.on]="unidade() === 'R'" (click)="unidade.set('R')" [disabled]="!temValores()">R$</button>
          </div>
          <button type="button" class="btn-hero" (click)="carregar()" [disabled]="carregando()">
            <span [class.girando]="carregando()">⟳</span> Atualizar
          </button>
        </div>
      </div>

      @if (erro()) { <div class="erro" role="alert">{{ erro() }}</div> }

      <div class="kpis">
        @for (k of kpis(); track k.titulo) {
          <div class="kpi">
            <div class="kpi-topo">
              <span class="kpi-ico" [style.background]="k.cor">{{ k.icone }}</span>
              <span class="kpi-titulo">{{ k.titulo }}</span>
            </div>
            <div class="kpi-valor">{{ k.valor }}</div>
            <div class="kpi-rodape">
              @if (k.delta) {
                <span class="delta" [class.sobe]="k.deltaSobe" [class.desce]="!k.deltaSobe">{{ k.delta }}</span>
                <span class="kpi-sub">vs. mês anterior</span>
              } @else {
                <span class="kpi-sub">{{ k.sub }}</span>
              }
            </div>
            @if (k.spark) {
              <svg class="spark" viewBox="0 0 120 36" preserveAspectRatio="none" aria-hidden="true">
                <path [attr.d]="k.sparkArea" [attr.fill]="k.cor" opacity=".18" />
                <path [attr.d]="k.spark" fill="none" [attr.stroke]="k.cor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
              </svg>
            }
          </div>
        }
      </div>
    </section>

    @if (carregando() && !dashboard()) {
      <div class="esqueleto"><div></div><div></div></div>
    }

    @if (dashboard()) {
    <!-- ============ LINHA 1: Comprado × Vendido + Situação ============ -->
    <div class="linha l-2-1">
      <section class="card">
        <header class="card-cab">
          <div class="card-tit"><span class="tit-ico azul">▮▮</span><div><h2>Comprado × Vendido</h2><small>{{ unidade() === 'L' ? 'litros' : 'reais' }} por mês · clique para fixar um mês</small></div></div>
          <div class="legenda">
            <span><i [style.background]="cor.comprado"></i>Comprado</span>
            <span><i [style.background]="cor.vendido"></i>Vendido</span>
          </div>
        </header>

        @if (!barras().length) {
          <div class="vazio">Sem dados nos últimos 12 meses.</div>
        } @else {
          <div class="grafico">
            <svg class="chart" [attr.viewBox]="'0 0 ' + B.w + ' ' + B.h" role="img" aria-label="Comprado e vendido por mês">
              @for (t of ticksBarras(); track $index) {
                <line [attr.x1]="B.x0" [attr.x2]="B.x1" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
                <text [attr.x]="B.x0 - 8" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
              }
              @for (b of barras(); track b.i) {
                <rect [attr.x]="b.slotX + 2" [attr.y]="B.topo" [attr.width]="b.slotW - 4" [attr.height]="B.base - B.topo" rx="8"
                      [attr.fill]="destaque() === b.i ? '#EEF2FF' : 'transparent'" />
                <g class="cresce" [style.animation-delay.ms]="b.i * 35">
                  <path [attr.d]="b.pathA" [attr.fill]="cor.comprado" [attr.opacity]="opac(b.i)" />
                  <path [attr.d]="b.pathB" [attr.fill]="cor.vendido" [attr.opacity]="opac(b.i)" />
                </g>
                <text [attr.x]="b.cx" [attr.y]="B.base + 20" text-anchor="middle" class="eixo" [class.forte]="destaque() === b.i">{{ b.mes }}</text>
                <text [attr.x]="b.cx" [attr.y]="B.base + 36" text-anchor="middle" class="eixo-ano">{{ b.ano }}</text>
              }
              <line [attr.x1]="B.x0" [attr.x2]="B.x1" [attr.y1]="B.base" [attr.y2]="B.base" class="base" />
              @for (b of barras(); track b.i) {
                <rect [attr.x]="b.slotX" [attr.y]="B.topo" [attr.width]="b.slotW" [attr.height]="B.h - B.topo" fill="transparent" class="alvo"
                      (mouseenter)="hover.set(b.i)" (mouseleave)="hover.set(null)" (click)="alternarMes(b.i)" />
              }
            </svg>
            @if (tooltip(); as tip) {
              <div class="tooltip" [style.left.%]="tip.esq">
                <strong>{{ tip.titulo }}</strong>
                <span><i [style.background]="cor.comprado"></i>Comprado <b>{{ tip.comprado }}</b></span>
                <span><i [style.background]="cor.vendido"></i>Vendido <b>{{ tip.vendido }}</b></span>
                <span class="tip-dif">Diferença <b>{{ tip.diferenca }}</b></span>
              </div>
            }
          </div>
          <details class="tabela">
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
        }
      </section>

      <section class="card">
        <header class="card-cab">
          <div class="card-tit"><span class="tit-ico verde">◐</span><div><h2>Situação dos pagamentos</h2><small>{{ tituloRosca() }}</small></div></div>
        </header>
        @if (rosca(); as r) {
          <div class="rosca-box">
            <svg class="rosca" viewBox="0 0 160 160" role="img" [attr.aria-label]="r.aria">
              <circle cx="80" cy="80" r="62" fill="none" stroke="#F1F5F9" stroke-width="22" />
              <circle cx="80" cy="80" r="62" fill="none" [attr.stroke]="cor.pago" stroke-width="22" stroke-linecap="butt"
                      [attr.stroke-dasharray]="r.dashPago" transform="rotate(-90 80 80)" class="arco" />
              <circle cx="80" cy="80" r="62" fill="none" [attr.stroke]="cor.pendente" stroke-width="22"
                      [attr.stroke-dasharray]="r.dashPend" [attr.stroke-dashoffset]="r.offPend" transform="rotate(-90 80 80)" class="arco" />
              <text x="80" y="78" text-anchor="middle" class="rosca-pct">{{ r.pctPago }}</text>
              <text x="80" y="98" text-anchor="middle" class="rosca-sub">recebido</text>
            </svg>
          </div>
          <div class="status-linhas">
            <div class="status"><span class="s-ico" [style.background]="cor.pago">✓</span><div><b>Pago</b><small>{{ r.pctPago }}</small></div><strong>{{ r.pago }}</strong></div>
            <div class="status"><span class="s-ico" [style.background]="cor.pendente">◷</span><div><b>Pendente</b><small>{{ r.pctPend }}</small></div><strong>{{ r.pendente }}</strong></div>
          </div>
        } @else {
          <div class="vazio">Sem dados de situação em {{ unidade() === 'L' ? 'litros' : 'reais' }}.</div>
        }
        @if (pendenciaMensal().length) {
          <div class="mini-tit">Pendente por mês</div>
          <div class="mini-barras">
            @for (p of pendenciaMensal(); track p.mes) {
              <div class="mini-col" [title]="p.titulo">
                <div class="mini-trilho"><div class="mini-pend" [style.height.%]="p.pct"></div></div>
                <span>{{ p.mes }}</span>
              </div>
            }
          </div>
        }
      </section>
    </div>

    <!-- ============ LINHA 2: Resultado + Preço médio ============ -->
    @if (temValores()) {
    <div class="linha l-1-1">
      <section class="card">
        <header class="card-cab">
          <div class="card-tit"><span class="tit-ico teal">±</span><div><h2>Resultado bruto por mês</h2><small>vendido (R$) − comprado (R$)</small></div></div>
          <div class="pilula">{{ resultadoTotal() }} em 12 meses</div>
        </header>
        <svg class="chart" [attr.viewBox]="'0 0 ' + R.w + ' ' + R.h" role="img" aria-label="Resultado bruto por mês">
          @for (t of resultado().ticks; track $index) {
            <line [attr.x1]="R.x0" [attr.x2]="R.x1" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
            <text [attr.x]="R.x0 - 8" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
          }
          <line [attr.x1]="R.x0" [attr.x2]="R.x1" [attr.y1]="resultado().zeroY" [attr.y2]="resultado().zeroY" class="base" />
          @for (b of resultado().barras; track b.i) {
            <rect class="cresce" [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" rx="4"
                  [attr.fill]="b.positivo ? cor.resultado : cor.negativo" [attr.opacity]="opac(b.i)" [style.animation-delay.ms]="b.i * 35">
              <title>{{ b.titulo }}</title>
            </rect>
            @if (destaque() === b.i || b.extremo) {
              <text [attr.x]="b.cx" [attr.y]="b.rotY" text-anchor="middle" class="rotulo">{{ b.rotulo }}</text>
            }
            <text [attr.x]="b.cx" [attr.y]="R.base + 20" text-anchor="middle" class="eixo">{{ b.mes }}</text>
            <rect [attr.x]="b.slotX" [attr.y]="R.topo" [attr.width]="b.slotW" [attr.height]="R.h - R.topo" fill="transparent" class="alvo"
                  (mouseenter)="hover.set(b.i)" (mouseleave)="hover.set(null)" (click)="alternarMes(b.i)" />
          }
        </svg>
      </section>

      <section class="card">
        <header class="card-cab">
          <div class="card-tit"><span class="tit-ico ambar">R$</span><div><h2>Preço médio por litro</h2><small>custo de compra × preço de venda</small></div></div>
          <div class="legenda">
            <span><i [style.background]="cor.comprado"></i>Compra</span>
            <span><i [style.background]="cor.vendido"></i>Venda</span>
          </div>
        </header>
        <svg class="chart" [attr.viewBox]="'0 0 ' + P.w + ' ' + P.h" role="img" aria-label="Preço médio de compra e venda por litro">
          @for (t of precos().ticks; track $index) {
            <line [attr.x1]="P.x0" [attr.x2]="P.x1" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
            <text [attr.x]="P.x0 - 8" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
          }
          <path [attr.d]="precos().faixa" [attr.fill]="cor.resultado" opacity=".12" />
          <path [attr.d]="precos().linhaC" fill="none" [attr.stroke]="cor.comprado" stroke-width="2.5" stroke-linejoin="round" class="desenha" />
          <path [attr.d]="precos().linhaV" fill="none" [attr.stroke]="cor.vendido" stroke-width="2.5" stroke-linejoin="round" class="desenha" />
          @for (p of precos().pontos; track p.i) {
            @if (destaque() === p.i) {
              <line [attr.x1]="p.x" [attr.x2]="p.x" [attr.y1]="P.topo" [attr.y2]="P.base" stroke="#94A3B8" stroke-dasharray="3 3" />
              <text [attr.x]="p.x" [attr.y]="p.yV - 12" text-anchor="middle" class="rotulo">{{ p.rotV }}</text>
              <text [attr.x]="p.x" [attr.y]="p.yC + 22" text-anchor="middle" class="rotulo">{{ p.rotC }}</text>
            }
            <circle [attr.cx]="p.x" [attr.cy]="p.yC" [attr.r]="destaque() === p.i ? 6 : 4" [attr.fill]="cor.comprado" stroke="#fff" stroke-width="2" />
            <circle [attr.cx]="p.x" [attr.cy]="p.yV" [attr.r]="destaque() === p.i ? 6 : 4" [attr.fill]="cor.vendido" stroke="#fff" stroke-width="2" />
            <text [attr.x]="p.x" [attr.y]="P.base + 20" text-anchor="middle" class="eixo">{{ p.mes }}</text>
            <rect [attr.x]="p.slotX" [attr.y]="P.topo" [attr.width]="p.slotW" [attr.height]="P.h - P.topo" fill="transparent" class="alvo"
                  (mouseenter)="hover.set(p.i)" (mouseleave)="hover.set(null)" (click)="alternarMes(p.i)" />
          }
        </svg>
        <div class="margem-litro">Margem média: <b>{{ precos().margemMedia }}</b> por litro</div>
      </section>
    </div>
    }
    }

    <!-- ============ LINHA 3: Estoque ============ -->
    @if (projecoes().length) {
      <div class="secao-tit"><h2>Previsão de estoque</h2><span class="chip-nova">nova</span><small>média de saída dos últimos {{ EST.diasMedia }} dias projetada para frente</small></div>
      <div class="linha l-1-1">
        @for (p of projecoes(); track p.local) {
          <section class="card">
            <header class="card-cab">
              <div class="card-tit"><span class="tit-ico azul">⛽</span><div><h2>Tanque {{ p.local }}</h2><small>saída média {{ litros(p.mediaDia) }}/dia</small></div></div>
              <span class="selo" [class.critico]="p.critico">{{ p.critico ? '● Comprar agora' : '✓ Estoque ok' }}</span>
            </header>
            <div class="tanque-linha">
              <svg class="tanque" viewBox="0 0 90 140" role="img" [attr.aria-label]="'Tanque ' + p.local + ' com ' + litros(p.hoje)">
                <defs><clipPath [attr.id]="'clip-' + p.local"><rect x="8" y="8" width="74" height="124" rx="16" /></clipPath></defs>
                <rect x="6" y="6" width="78" height="128" rx="18" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="3" />
                <g [attr.clip-path]="'url(#clip-' + p.local + ')'">
                  <rect x="8" [attr.y]="132 - p.nivelPx" width="74" [attr.height]="p.nivelPx" [attr.fill]="p.critico ? '#F97316' : cor.comprado" class="nivel" />
                  <rect x="8" [attr.y]="132 - p.nivelPx" width="74" height="4" fill="#fff" opacity=".35" />
                </g>
                <text x="45" y="76" text-anchor="middle" class="tanque-pct">{{ p.pctTexto }}</text>
              </svg>
              <div class="tanque-kpis">
                <div><small>Estoque hoje</small><b>{{ litros(p.hoje) }}</b></div>
                <div><small>Esvazia em</small><b [class.txt-alerta]="p.critico">{{ p.dias === null ? '—' : diasTexto(p.dias) }}</b></div>
                <div><small>Comprar até</small><b>{{ p.comprarAte }}</b></div>
                <div><small>Capacidade de referência</small><b>{{ litros(p.capacidade) }}</b></div>
              </div>
            </div>
            <svg class="chart" [attr.viewBox]="'0 0 ' + EST.w + ' ' + EST.h" role="img" [attr.aria-label]="'Estoque do tanque ' + p.local + ' e projeção'">
              @for (t of p.ticks; track $index) {
                <line [attr.x1]="EST.x0" [attr.x2]="EST.x1" [attr.y1]="t.y" [attr.y2]="t.y" class="grade" />
                <text [attr.x]="EST.x0 - 6" [attr.y]="t.y + 4" text-anchor="end" class="eixo">{{ t.label }}</text>
              }
              <rect [attr.x]="p.hojeX" [attr.y]="EST.topo" [attr.width]="EST.x1 - p.hojeX" [attr.height]="EST.base - EST.topo" fill="#F8FAFC" />
              <line [attr.x1]="EST.x0" [attr.x2]="EST.x1" [attr.y1]="p.segY" [attr.y2]="p.segY" stroke="#F97316" stroke-dasharray="4 4" opacity=".7" />
              <text [attr.x]="EST.x0 + 4" [attr.y]="p.segY - 5" class="eixo">estoque de segurança</text>
              <path [attr.d]="p.area" [attr.fill]="cor.comprado" opacity=".12" />
              <path [attr.d]="p.real" fill="none" [attr.stroke]="cor.comprado" stroke-width="2.5" stroke-linejoin="round" class="desenha" />
              <path [attr.d]="p.proj" fill="none" [attr.stroke]="cor.comprado" stroke-width="2.5" stroke-dasharray="6 5" />
              <line [attr.x1]="p.hojeX" [attr.x2]="p.hojeX" [attr.y1]="EST.topo" [attr.y2]="EST.base" stroke="#64748B" />
              <circle [attr.cx]="p.hojeX" [attr.cy]="p.hojeY" r="5" [attr.fill]="cor.comprado" stroke="#fff" stroke-width="2" />
              <text [attr.x]="p.hojeX" [attr.y]="EST.base + 16" text-anchor="middle" class="eixo forte">hoje</text>
              @if (p.zeroX !== null) {
                <circle [attr.cx]="p.zeroX" [attr.cy]="EST.base" r="6" fill="#DC2626" stroke="#fff" stroke-width="2" class="pulsa" />
                <text [attr.x]="p.zeroX - 10" [attr.y]="EST.base - 10" text-anchor="end" class="rotulo alerta">{{ p.rotZero }}</text>
              }
              <text [attr.x]="EST.x0" [attr.y]="EST.base + 32" class="eixo">{{ p.rotIni }}</text>
              <text [attr.x]="EST.x1" [attr.y]="EST.base + 32" text-anchor="end" class="eixo">{{ p.rotFim }}</text>
            </svg>
          </section>
        }
      </div>
    }
  </div>
  `,
  styles: [`
    :host { display: block; --carvao: #2B2C2D; --amarelo: #F5C400; }
    .page { padding: 20px 24px 40px; max-width: 1400px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; color: #0F172A; }

    /* HERO */
    .hero { background: radial-gradient(1200px 300px at 100% -40%, rgba(245,196,0,.22), transparent 60%), var(--carvao); color: #F8FAFC;
            border-radius: 20px; padding: 24px; display: flex; flex-direction: column; gap: 20px; box-shadow: 0 10px 30px rgba(15,23,42,.18); }
    .hero-topo { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
    .hero-eyebrow { font-size: 12px; font-weight: 600; color: #CBD5E1; display: flex; align-items: center; gap: 8px; text-transform: uppercase; letter-spacing: .06em; }
    .hero h1 { margin: 6px 0 2px; font-size: 30px; font-weight: 800; letter-spacing: -.02em; }
    .hero p { margin: 0; color: #CBD5E1; font-size: 14px; }
    .chip-teste { background: var(--amarelo); color: #111827; font-weight: 800; padding: 3px 8px; border-radius: 6px; letter-spacing: .04em; }
    .hero-acoes { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .seg { display: flex; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.16); border-radius: 10px; padding: 3px; }
    .seg button { border: 0; background: transparent; color: #E2E8F0; padding: 8px 16px; min-height: 36px; border-radius: 8px; cursor: pointer; font: inherit; font-weight: 600; }
    .seg button.on { background: var(--amarelo); color: #111827; }
    .seg button:disabled { opacity: .4; cursor: not-allowed; }
    .btn-hero { border: 1px solid rgba(255,255,255,.2); background: rgba(255,255,255,.06); color: #F8FAFC; border-radius: 10px; padding: 8px 14px; min-height: 42px; cursor: pointer; font: inherit; font-weight: 600; }
    .btn-hero:hover { background: rgba(255,255,255,.12); }
    .girando { display: inline-block; animation: gira 1s linear infinite; }
    @keyframes gira { to { transform: rotate(360deg); } }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
    .kpi { position: relative; overflow: hidden; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); border-radius: 16px; padding: 16px 16px 44px; display: flex; flex-direction: column; gap: 6px; }
    .kpi-topo { display: flex; align-items: center; gap: 8px; }
    .kpi-ico { width: 28px; height: 28px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; font-size: 14px; color: #fff; font-weight: 700; }
    .kpi-titulo { font-size: 13px; color: #CBD5E1; font-weight: 600; }
    .kpi-valor { font-size: 26px; font-weight: 800; letter-spacing: -.02em; }
    .kpi-rodape { display: flex; gap: 8px; align-items: center; font-size: 12px; }
    .kpi-sub { color: #94A3B8; }
    .delta { font-weight: 700; padding: 2px 8px; border-radius: 999px; }
    .delta.sobe { background: rgba(22,163,74,.2); color: #86EFAC; }
    .delta.desce { background: rgba(220,38,38,.2); color: #FCA5A5; }
    .spark { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 40px; }
    .erro { background: #FEE2E2; color: #7F1D1D; border-radius: 10px; padding: 10px 14px; }

    /* GRID */
    .linha { display: grid; gap: 20px; }
    .l-2-1 { grid-template-columns: minmax(0, 2fr) minmax(300px, 1fr); }
    .l-1-1 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (max-width: 1100px) { .l-2-1, .l-1-1 { grid-template-columns: minmax(0, 1fr); } }

    /* CARD */
    .card { background: #fff; border: 1px solid #E5E7EB; border-radius: 18px; padding: 20px; display: flex; flex-direction: column; gap: 14px; min-width: 0;
            box-shadow: 0 1px 2px rgba(15,23,42,.04), 0 8px 24px rgba(15,23,42,.06); }
    .card-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .card-tit { display: flex; gap: 12px; align-items: center; }
    .card-tit h2 { margin: 0; font-size: 17px; font-weight: 700; }
    .card-tit small { color: #64748B; font-size: 13px; }
    .tit-ico { width: 38px; height: 38px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 14px; flex: 0 0 38px; }
    .tit-ico.azul { background: #DBEAFE; color: #1D4ED8; }
    .tit-ico.verde { background: #DCFCE7; color: #15803D; }
    .tit-ico.teal { background: #CCFBF1; color: #0F766E; }
    .tit-ico.ambar { background: #FEF3C7; color: #92400E; font-size: 12px; }
    .legenda { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: #334155; align-items: center; }
    .legenda span { display: inline-flex; gap: 6px; align-items: center; }
    .legenda i, .tooltip i { display: inline-block; width: 12px; height: 12px; border-radius: 4px; }
    .pilula { background: #F0FDFA; color: #115E59; border: 1px solid #99F6E4; border-radius: 999px; padding: 6px 12px; font-size: 13px; font-weight: 700; }

    /* CHARTS */
    .grafico { position: relative; }
    svg.chart { width: 100%; height: auto; display: block; overflow: visible; }
    .grade { stroke: #EEF2F6; stroke-width: 1; }
    .base { stroke: #94A3B8; stroke-width: 1; }
    .eixo { font-size: 11px; fill: #64748B; }
    .eixo-ano { font-size: 10px; fill: #94A3B8; }
    .forte { fill: #0F172A; font-weight: 700; }
    .rotulo { font-size: 11px; font-weight: 700; fill: #0F172A; paint-order: stroke; stroke: #fff; stroke-width: 3px; }
    .rotulo.alerta { fill: #B91C1C; }
    .alvo { cursor: pointer; }
    .cresce { transform-box: fill-box; transform-origin: bottom; animation: cresce .6s cubic-bezier(.2,.8,.2,1) both; }
    @keyframes cresce { from { transform: scaleY(0); } to { transform: scaleY(1); } }
    .desenha { stroke-dasharray: 2000; stroke-dashoffset: 2000; animation: desenha 1.2s ease-out forwards; }
    @keyframes desenha { to { stroke-dashoffset: 0; } }
    .pulsa { animation: pulsa 1.6s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes pulsa { 50% { transform: scale(1.35); opacity: .7; } }
    @media (prefers-reduced-motion: reduce) { .cresce, .desenha, .pulsa, .girando, .arco, .nivel { animation: none !important; stroke-dashoffset: 0; } }
    .tooltip { position: absolute; top: 6px; transform: translateX(-50%); background: #0F172A; color: #F8FAFC; border-radius: 12px; padding: 12px 14px; font-size: 13px;
               box-shadow: 0 12px 30px rgba(15,23,42,.25); pointer-events: none; min-width: 210px; display: flex; flex-direction: column; gap: 5px; }
    .tooltip span { display: flex; gap: 8px; align-items: center; }
    .tooltip b { margin-left: auto; }
    .tip-dif { border-top: 1px solid rgba(255,255,255,.15); padding-top: 6px; color: #CBD5E1; }
    .tabela summary { cursor: pointer; color: #1D4ED8; font-weight: 600; font-size: 14px; }
    .tabela-wrap { overflow-x: auto; margin-top: 8px; }
    table { border-collapse: collapse; width: 100%; font-size: 13px; }
    th, td { padding: 8px; border-bottom: 1px solid #F1F5F9; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    th { color: #64748B; font-weight: 600; }
    .vazio { padding: 32px; text-align: center; color: #64748B; }

    /* ROSCA */
    .rosca-box { display: flex; justify-content: center; }
    svg.rosca { width: 190px; height: 190px; }
    .arco { animation: arco 1s ease-out both; }
    @keyframes arco { from { opacity: 0; } }
    .rosca-pct { font-size: 26px; font-weight: 800; fill: #0F172A; }
    .rosca-sub { font-size: 12px; fill: #64748B; }
    .status-linhas { display: flex; flex-direction: column; gap: 8px; }
    .status { display: grid; grid-template-columns: 32px 1fr auto; gap: 10px; align-items: center; background: #F8FAFC; border-radius: 12px; padding: 10px 12px; }
    .status div { display: flex; flex-direction: column; }
    .status small { color: #64748B; }
    .s-ico { width: 32px; height: 32px; border-radius: 10px; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 800; }
    .mini-tit { font-size: 12px; font-weight: 700; color: #64748B; text-transform: uppercase; letter-spacing: .05em; margin-top: 4px; }
    .mini-barras { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 4px; align-items: end; }
    .mini-col { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 10px; color: #64748B; }
    .mini-trilho { width: 100%; height: 56px; background: #DCFCE7; border-radius: 6px; overflow: hidden; display: flex; align-items: flex-end; }
    .mini-pend { width: 100%; background: #F97316; border-radius: 6px 6px 0 0; transition: height .4s; }

    .margem-litro { font-size: 14px; color: #334155; background: #F8FAFC; border-radius: 10px; padding: 10px 12px; }

    /* ESTOQUE */
    .secao-tit { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 4px; }
    .secao-tit h2 { margin: 0; font-size: 20px; font-weight: 800; }
    .secao-tit small { color: #64748B; font-size: 13px; }
    .chip-nova { background: #DBEAFE; color: #1E3A8A; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; text-transform: uppercase; }
    .selo { font-size: 12px; font-weight: 700; padding: 6px 12px; border-radius: 999px; background: #DCFCE7; color: #14532D; }
    .selo.critico { background: #FFEDD5; color: #7C2D12; }
    .tanque-linha { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
    svg.tanque { width: 84px; height: 130px; flex: 0 0 84px; }
    .nivel { transition: y .6s, height .6s; }
    .tanque-pct { font-size: 18px; font-weight: 800; fill: #0F172A; paint-order: stroke; stroke: #fff; stroke-width: 4px; }
    .tanque-kpis { flex: 1 1 260px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .tanque-kpis div { display: flex; flex-direction: column; gap: 2px; background: #F8FAFC; border-radius: 12px; padding: 10px 12px; }
    .tanque-kpis small { color: #64748B; font-size: 12px; }
    .tanque-kpis b { font-size: 18px; }
    .txt-alerta { color: #C2410C; }

    .esqueleto { display: grid; grid-template-columns: 2fr 1fr; gap: 20px; }
    .esqueleto div { height: 320px; border-radius: 18px; background: linear-gradient(90deg, #F1F5F9, #E2E8F0, #F1F5F9); background-size: 200% 100%; animation: brilho 1.2s infinite; }
    @keyframes brilho { to { background-position: -200% 0; } }
  `],
})
export class NovosGraficosComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  readonly cor = COR;
  readonly B = BAR;
  readonly R = RES;
  readonly P = PRE;
  readonly EST = EST;

  carregando = signal(false);
  erro = signal<string | null>(null);
  dashboard = signal<DashboardData | null>(null);
  historico = signal<TanqueHistoricoData | null>(null);
  unidade = signal<Unidade>('L');
  hover = signal<number | null>(null);
  mesSelecionado = signal<number | null>(null);

  destaque = computed(() => this.hover() ?? this.mesSelecionado());
  filial = computed(() => this.auth.getGaragem() ?? '');

  private meses = computed(() =>
    [...(this.dashboard()?.comparativo_12_meses ?? [])].sort((a, b) => String(a.mes_ref).localeCompare(String(b.mes_ref))),
  );

  temValores = computed(() => this.meses().some(m => Number(m.comprado_valor ?? 0) > 0 || Number(m.vendido_valor ?? 0) > 0));

  periodoTexto = computed(() => {
    const m = this.meses();
    return m.length ? `${this.nomeMes(String(m[0].mes_ref))} a ${this.nomeMes(String(m[m.length - 1].mes_ref))}` : '—';
  });

  private serie = computed(() => {
    const r = this.unidade() === 'R';
    return this.meses().map(m => ({
      ref: String(m.mes_ref ?? ''),
      comprado: Number((r ? m.comprado_valor : m.comprado_litros) ?? 0),
      vendido: Number((r ? m.vendido_valor : m.vendido_litros) ?? 0),
    }));
  });

  /* ---------------- KPIs do topo ---------------- */
  kpis = computed(() => {
    const s = this.serie();
    const m = this.meses();
    const soma = (f: (x: typeof s[number]) => number) => s.reduce((a, x) => a + f(x), 0);
    const delta = (vals: number[]) => {
      if (vals.length < 2 || !vals[vals.length - 2]) return null;
      const d = (vals[vals.length - 1] - vals[vals.length - 2]) / Math.abs(vals[vals.length - 2]);
      return { txt: `${d >= 0 ? '▲' : '▼'} ${nf1.format(Math.abs(d * 100))}%`, sobe: d >= 0 };
    };
    const vc = s.map(x => x.comprado);
    const vv = s.map(x => x.vendido);
    const resultado = m.map(x => Number(x.vendido_valor ?? 0) - Number(x.comprado_valor ?? 0));
    const tanque = Number(this.dashboard()?.totais?.combustivel_tanque_litros ?? NaN);
    const dc = delta(vc), dv = delta(vv), dr = delta(resultado);

    const lista: any[] = [
      { titulo: 'Comprado (12 meses)', icone: '↓', cor: COR.comprado, valor: this.formatarCurto(soma(x => x.comprado)), delta: dc?.txt, deltaSobe: dc?.sobe, ...this.spark(vc) },
      { titulo: 'Vendido (12 meses)', icone: '↑', cor: COR.vendido, valor: this.formatarCurto(soma(x => x.vendido)), delta: dv?.txt, deltaSobe: dv?.sobe, ...this.spark(vv) },
    ];
    if (this.temValores()) {
      lista.push({ titulo: 'Resultado bruto (12 meses)', icone: '±', cor: COR.resultado, valor: nfBRL0.format(resultado.reduce((a, b) => a + b, 0)), delta: dr?.txt, deltaSobe: dr?.sobe, ...this.spark(resultado) });
    }
    if (!isNaN(tanque)) {
      lista.push({ titulo: 'Estoque no tanque', icone: '⛽', cor: '#64748B', valor: this.litros(tanque), sub: 'nível atual da filial' });
    }
    return lista;
  });

  /* ---------------- Comprado × Vendido ---------------- */
  private escala = computed(() => escalaRedonda(Math.max(0, ...this.serie().flatMap(s => [s.comprado, s.vendido])), 4));

  ticksBarras = computed<Tick[]>(() => {
    const { topo, passo } = this.escala();
    const out: Tick[] = [];
    for (let v = 0; v <= topo + passo / 2; v += passo) out.push({ y: BAR.base - (v / topo) * (BAR.base - BAR.topo), label: this.rotuloEixo(v, this.unidade()) });
    return out;
  });

  barras = computed(() => {
    const s = this.serie();
    if (!s.length) return [];
    const { topo } = this.escala();
    const slot = (BAR.x1 - BAR.x0) / s.length;
    const h = (v: number) => (Math.max(0, v) / topo) * (BAR.base - BAR.topo);
    return s.map((x, i) => {
      const cx = BAR.x0 + slot * i + slot / 2;
      const [ano] = x.ref.split('-');
      const anoAnt = i > 0 ? s[i - 1].ref.split('-')[0] : null;
      return {
        i, cx, slotX: BAR.x0 + slot * i, slotW: slot,
        pathA: barraTopo(cx - BAR.larg - BAR.folga / 2, BAR.base, BAR.larg, h(x.comprado)),
        pathB: barraTopo(cx + BAR.folga / 2, BAR.base, BAR.larg, h(x.vendido)),
        mes: this.mesCurto(x.ref), ano: i === 0 || ano !== anoAnt ? ano : '',
      };
    });
  });

  tooltip = computed(() => {
    const i = this.destaque();
    const s = this.serie();
    if (i === null || !s[i]) return null;
    const slot = (BAR.x1 - BAR.x0) / s.length;
    const dif = s[i].comprado - s[i].vendido;
    return {
      esq: Math.min(82, Math.max(18, ((BAR.x0 + slot * i + slot / 2) / BAR.w) * 100)),
      titulo: this.nomeMes(s[i].ref),
      comprado: this.formatar(s[i].comprado),
      vendido: this.formatar(s[i].vendido),
      diferenca: (dif >= 0 ? '+' : '−') + this.formatar(Math.abs(dif)),
    };
  });

  linhasTabela = computed(() => this.serie().map(s => {
    const d = s.comprado - s.vendido;
    return { mes: this.nomeMes(s.ref), comprado: this.formatar(s.comprado), vendido: this.formatar(s.vendido), diferenca: (d >= 0 ? '+' : '−') + this.formatar(Math.abs(d)) };
  }));

  /* ---------------- Situação ---------------- */
  rosca = computed(() => {
    const d = this.dashboard();
    if (!d) return null;
    const r = this.unidade() === 'R';
    const sel = this.mesSelecionado();
    let pago: number | null = null, pend: number | null = null;
    if (sel !== null && this.meses()[sel]) {
      const m = this.meses()[sel];
      pago = (r ? m.vendido_valor_pago : m.vendido_litros_pago) ?? null;
      pend = (r ? m.vendido_valor_pendente : m.vendido_litros_pendente) ?? null;
    } else {
      const st = (n: string) => d.status_resumo?.find(s => String(s.status).toLowerCase() === n);
      pago = (r ? st('pago')?.valor_total : st('pago')?.litros_total) ?? null;
      pend = (r ? st('pendente')?.valor_total : st('pendente')?.litros_total) ?? null;
    }
    if (pago === null && pend === null) return null;
    const vP = Number(pago ?? 0), vN = Number(pend ?? 0), tot = vP + vN;
    if (tot <= 0) return null;
    const C = 2 * Math.PI * 62, f = vP / tot, gap = f > 0 && f < 1 ? 3 : 0;
    const pct = (x: number) => nf1.format(x * 100) + '%';
    return {
      pago: this.formatar(vP), pendente: this.formatar(vN), pctPago: pct(f), pctPend: pct(1 - f),
      dashPago: `${Math.max(0, C * f - gap)} ${C}`, dashPend: `${Math.max(0, C * (1 - f) - gap)} ${C}`, offPend: `${-C * f}`,
      aria: `Pago ${pct(f)}, pendente ${pct(1 - f)}`,
    };
  });

  tituloRosca = computed(() => {
    const sel = this.mesSelecionado();
    const m = sel !== null ? this.meses()[sel] : null;
    return m ? this.nomeMes(String(m.mes_ref)) : 'período do Dashboard';
  });

  pendenciaMensal = computed(() => {
    const r = this.unidade() === 'R';
    const lista = this.meses().map(m => {
      const p = Number((r ? m.vendido_valor_pago : m.vendido_litros_pago) ?? NaN);
      const n = Number((r ? m.vendido_valor_pendente : m.vendido_litros_pendente) ?? NaN);
      return { m, p, n };
    });
    if (!lista.some(x => !isNaN(x.p) || !isNaN(x.n))) return [];
    return lista.map(({ m, p, n }) => {
      const tot = (isNaN(p) ? 0 : p) + (isNaN(n) ? 0 : n);
      const pct = tot > 0 ? ((isNaN(n) ? 0 : n) / tot) * 100 : 0;
      return { mes: this.mesCurto(String(m.mes_ref)).charAt(0).toUpperCase(), pct, titulo: `${this.nomeMes(String(m.mes_ref))}: ${nf1.format(pct)}% pendente` };
    });
  });

  /* ---------------- Resultado bruto ---------------- */
  resultado = computed(() => {
    const m = this.meses();
    const vals = m.map(x => Number(x.vendido_valor ?? 0) - Number(x.comprado_valor ?? 0));
    const max = Math.max(0, ...vals), min = Math.min(0, ...vals);
    const { topo, passo } = escalaRedonda(Math.max(max, -min) || 1, 3);
    const lo = min < 0 ? -passo * Math.ceil(-min / passo) : 0;
    const hi = max > 0 ? topo : passo;
    const sy = (v: number) => RES.base - ((v - lo) / (hi - lo)) * (RES.base - RES.topo);
    const zeroY = sy(0);
    const ticks: Tick[] = [];
    for (let v = lo; v <= hi + passo / 2; v += passo) ticks.push({ y: sy(v), label: this.rotuloEixo(v, 'R') });
    const slot = (RES.x1 - RES.x0) / Math.max(1, vals.length);
    const w = Math.min(28, slot * 0.6);
    const iMax = vals.indexOf(Math.max(...vals)), iMin = vals.indexOf(Math.min(...vals));
    const barras = vals.map((v, i) => {
      const cx = RES.x0 + slot * i + slot / 2;
      const y = v >= 0 ? sy(v) : zeroY;
      return {
        i, cx, x: cx - w / 2, w, y, h: Math.abs(sy(v) - zeroY), positivo: v >= 0, slotX: RES.x0 + slot * i, slotW: slot,
        mes: this.mesCurto(String(m[i].mes_ref)), rotulo: this.curtoBRL(v), rotY: v >= 0 ? sy(v) - 6 : sy(v) + 14,
        extremo: i === iMax || i === iMin, titulo: `${this.nomeMes(String(m[i].mes_ref))}: ${nfBRL.format(v)}`,
      };
    });
    return { ticks, zeroY, barras };
  });

  resultadoTotal = computed(() => nfBRL0.format(this.meses().reduce((a, x) => a + Number(x.vendido_valor ?? 0) - Number(x.comprado_valor ?? 0), 0)));

  /* ---------------- Preço médio por litro ---------------- */
  precos = computed(() => {
    const m = this.meses();
    const pc = m.map(x => (Number(x.comprado_litros) > 0 ? Number(x.comprado_valor ?? 0) / Number(x.comprado_litros) : NaN));
    const pv = m.map(x => (Number(x.vendido_litros) > 0 ? Number(x.vendido_valor ?? 0) / Number(x.vendido_litros) : NaN));
    const todos = [...pc, ...pv].filter(v => isFinite(v) && v > 0);
    const lo0 = todos.length ? Math.min(...todos) : 0, hi0 = todos.length ? Math.max(...todos) : 1;
    // Eixo de preço não começa em zero de propósito (é linha, não barra): faixa útil com folga.
    const passo = [0.05, 0.1, 0.2, 0.25, 0.5, 1].find(p => (hi0 - lo0) / p <= 4) ?? 1;
    const lo = Math.floor(lo0 / passo) * passo - passo, hi = Math.ceil(hi0 / passo) * passo + passo / 2;
    const sy = (v: number) => PRE.base - ((v - lo) / (hi - lo)) * (PRE.base - PRE.topo);
    const slot = (PRE.x1 - PRE.x0) / Math.max(1, m.length);
    const xs = m.map((_, i) => PRE.x0 + slot * i + slot / 2);
    const linha = (arr: number[]) => arr.map((v, i) => (isFinite(v) ? `${i && isFinite(arr[i - 1]) ? 'L' : 'M'}${xs[i].toFixed(1)},${sy(v).toFixed(1)}` : '')).join('');
    const validos = m.map((_, i) => i).filter(i => isFinite(pc[i]) && isFinite(pv[i]));
    const faixa = validos.length
      ? 'M' + validos.map(i => `${xs[i].toFixed(1)},${sy(pv[i]).toFixed(1)}`).join('L') + 'L' + [...validos].reverse().map(i => `${xs[i].toFixed(1)},${sy(pc[i]).toFixed(1)}`).join('L') + 'Z'
      : '';
    const ticks: Tick[] = [];
    for (let v = Math.ceil(lo / passo) * passo; v <= hi; v += passo) ticks.push({ y: sy(v), label: 'R$ ' + nf2.format(v) });
    const margens = validos.map(i => pv[i] - pc[i]);
    return {
      ticks, faixa, linhaC: linha(pc), linhaV: linha(pv),
      pontos: m.map((x, i) => ({ i, x: xs[i], yC: sy(isFinite(pc[i]) ? pc[i] : lo), yV: sy(isFinite(pv[i]) ? pv[i] : lo), slotX: PRE.x0 + slot * i, slotW: slot,
        mes: this.mesCurto(String(x.mes_ref)), rotC: isFinite(pc[i]) ? 'R$ ' + nf2.format(pc[i]) : '—', rotV: isFinite(pv[i]) ? 'R$ ' + nf2.format(pv[i]) : '—' }))
        .filter((_, i) => isFinite(pc[i]) || isFinite(pv[i])),
      margemMedia: margens.length ? 'R$ ' + nf2.format(margens.reduce((a, b) => a + b, 0) / margens.length) : '—',
    };
  });

  /* ---------------- Estoque ---------------- */
  projecoes = computed(() => (this.historico()?.locais ?? []).map(l => this.projetar(l)));

  ngOnInit(): void { this.carregar(); }

  carregar(): void {
    this.carregando.set(true);
    this.erro.set(null);
    const fim = new Date();
    const ini = new Date(fim.getFullYear(), fim.getMonth(), fim.getDate() - EST.diasHist);
    forkJoin({
      dashboard: this.api.getDashboard(),
      historico: this.api.getTanqueHistoricoPrivado({ data_inicio: isoLocal(ini), data_fim: isoLocal(fim) }),
    }).subscribe({
      next: ({ dashboard, historico }) => {
        this.dashboard.set(dashboard);
        this.historico.set(historico);
        if (!this.temValores()) this.unidade.set('L');
        this.carregando.set(false);
      },
      error: () => { this.erro.set('Não foi possível carregar os dados. Tente atualizar.'); this.carregando.set(false); },
    });
  }

  alternarMes(i: number): void { this.mesSelecionado.update(a => (a === i ? null : i)); }
  opac(i: number): number { const d = this.destaque(); return d === null || d === i ? 1 : 0.3; }
  litros(v: number): string { return `${nfInt.format(Math.round(v))} L`; }
  diasTexto(d: number): string { return d > 60 ? '+60 dias' : `${nf1.format(d)} dias`; }

  private formatar(v: number): string { return this.unidade() === 'R' ? nfBRL.format(v) : this.litros(v); }
  private formatarCurto(v: number): string {
    if (this.unidade() === 'R') return this.curtoBRL(v);
    return Math.abs(v) >= 1e6 ? `${nf1.format(v / 1e6)} mi L` : Math.abs(v) >= 1e4 ? `${nf1.format(v / 1e3)} mil L` : this.litros(v);
  }
  private curtoBRL(v: number): string {
    const s = v < 0 ? '−' : '', a = Math.abs(v);
    return a >= 1e6 ? `${s}R$ ${nf1.format(a / 1e6)} mi` : a >= 1e3 ? `${s}R$ ${nf1.format(a / 1e3)} mil` : `${s}${nfBRL0.format(a)}`;
  }
  private rotuloEixo(v: number, u: Unidade): string {
    if (v === 0) return '0';
    const s = v < 0 ? '−' : '', a = Math.abs(v), p = u === 'R' ? 'R$ ' : '';
    if (a >= 1e6) return `${s}${p}${nf1.format(a / 1e6)} mi`;
    if (a >= 1e3) return `${s}${p}${nf1.format(a / 1e3)} mil`;
    return `${s}${p}${nfInt.format(a)}`;
  }
  private nomeMes(ref: string): string { const [a, m] = ref.split('-'); const n = MESES[Number(m) - 1]; return n ? `${n}/${a}` : ref; }
  private mesCurto(ref: string): string { return MESES[Number(ref.split('-')[1]) - 1] ?? ref; }

  private spark(vals: number[]) {
    if (vals.length < 2) return { spark: '', sparkArea: '' };
    const lo = Math.min(...vals), hi = Math.max(...vals), r = hi - lo || 1;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * 120, 34 - ((v - lo) / r) * 26] as const);
    const linha = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    return { spark: linha, sparkArea: `${linha}L120,36L0,36Z` };
  }

  private projetar(l: TanqueHistoricoLocal) {
    const pontos = [...(l.pontos ?? [])].sort((a, b) => String(a.data).localeCompare(String(b.data)));
    const hoje = Number(l.saldo_final_litros ?? pontos.at(-1)?.saldo_litros ?? 0);
    const rec = pontos.slice(-EST.diasMedia);
    const mediaDia = rec.length ? rec.reduce((s, p) => s + Number(p.saida_litros ?? 0), 0) / rec.length : 0;
    const dias = mediaDia > 0 ? Math.max(0, hoje) / mediaDia : null;
    const nHist = Math.max(1, pontos.length - 1);
    const hor = nHist + EST.diasFut;
    const sx = (d: number) => EST.x0 + (d / hor) * (EST.x1 - EST.x0);
    const picoHist = Math.max(1, hoje, ...pontos.map(p => Number(p.saldo_litros ?? 0)));
    const { topo, passo } = escalaRedonda(picoHist, 4);
    const sy = (v: number) => EST.base - (Math.max(0, v) / topo) * (EST.base - EST.topo);
    const real = pontos.map((p, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(Number(p.saldo_litros ?? 0)).toFixed(1)}`).join('');
    const area = pontos.length ? `${real}L${sx(pontos.length - 1).toFixed(1)},${EST.base}L${sx(0).toFixed(1)},${EST.base}Z` : '';
    const hojeX = sx(nHist);
    let proj = '', zeroX: number | null = null;
    if (dias !== null) {
      const dv = Math.min(dias, EST.diasFut);
      proj = `M${hojeX.toFixed(1)},${sy(hoje).toFixed(1)}L${sx(nHist + dv).toFixed(1)},${sy(hoje - mediaDia * dv).toFixed(1)}`;
      if (dias <= EST.diasFut) zeroX = sx(nHist + dias);
    }
    const ticks: Tick[] = [];
    for (let v = 0; v <= topo + passo / 2; v += passo) ticks.push({ y: sy(v), label: v === 0 ? '0' : v >= 1000 ? `${nf1.format(v / 1000)} mil L` : `${nfInt.format(v)} L` });
    const d0 = new Date();
    const mais = (n: number) => { const d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + Math.floor(n)); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
    // Capacidade de referência: maior saldo visto no período (não há capacidade cadastrada do tanque da filial).
    const capacidade = Math.ceil(picoHist / 1000) * 1000;
    const pct = Math.max(0, Math.min(1, hoje / capacidade));
    return {
      local: l.local, hoje, mediaDia, dias, capacidade,
      comprarAte: dias === null ? '—' : dias <= EST.diasSeg ? 'hoje' : mais(dias - EST.diasSeg),
      critico: dias !== null && dias <= EST.diasSeg + 3,
      ticks, real, area, proj, hojeX, hojeY: sy(hoje), zeroX,
      rotZero: dias !== null ? `vazio em ${mais(dias)}` : '',
      rotIni: pontos[0]?.data ? String(pontos[0].data).slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '',
      rotFim: mais(EST.diasFut),
      segY: sy(mediaDia * EST.diasSeg),
      nivelPx: pct * 124, pctTexto: nfInt.format(pct * 100) + '%',
    };
  }
}

function escalaRedonda(max: number, div: number): { topo: number; passo: number } {
  if (!(max > 0)) return { topo: 1, passo: 0.25 };
  const bruto = max / div, mag = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 2, 2.5, 5, 10].map(m => m * mag).find(p => p >= bruto) ?? 10 * mag;
  return { topo: passo * Math.ceil(max / passo), passo };
}

function barraTopo(x: number, base: number, w: number, h: number): string {
  if (!(h > 0)) return '';
  const r = Math.min(5, h, w / 2), y = base - h;
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`;
}

function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
