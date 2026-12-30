/* Gera o horário de um mês. Não depende da página nem do Firebase.
   dias:    [{noMes, semana, fds, precisa:{'1':n,'2':n,'3':n}, movimento:{out:x,in:x}}] (1 = dia médio do mês)  por ordem, com uma semana de margem antes e depois do mês
   pessoas: [{id, quota, pode:[códigos], fixo:[código|null], so:[[códigos]|null]}]
            fixo = já decidido (pedido, marcação à mão ou dia fora do mês; '' = fora do mês e por preencher)
            so   = turnos permitidos nesse dia, quando um pedido os altera
   pessoas[].noite (opcional): lugar na ordem de quem faz o turno 3, 0 = primeira escolha
   grupos:  {out:[códigos], in:[códigos]} turnos que contam para os check-outs e para os check-ins
   balcao:  [códigos] que garantem a receção durante as pausas dos colegas
   turnos:  {código:{ini,fim,pausa}} em minutos; descanso em minutos */
export const MAX_SEGUIDOS=6;
const COBRE=['1','2','3'];

/* Marca a pausa de cada pessoa da receção num dia. Parte da hora sugerida e desencontra-as
   (até 1 hora antes ou depois) para ficar sempre alguém ao balcão.
   codigos: turnos do dia; turnos[c].pausa = {ini,dur} ou null; balcao = turnos que contam como receção.
   Devolve pausas (minutos, pela ordem de codigos) e vazias (pausas em que ninguém fica ao balcão). */
export function planearPausas(codigos,turnos,balcao){
  const l=codigos.map(c=>({c,t:turnos[c]})),ini=l.map(x=>x.t?.pausa?x.t.pausa.ini:null);
  const mexe=l.map((x,i)=>balcao.includes(x.c)&&x.t?.pausa?i:-1).filter(i=>i>=0);
  const gente=l.map((x,i)=>balcao.includes(x.c)&&x.t?i:-1).filter(i=>i>=0);
  const emPausa=(i,m)=>ini[i]!==null&&m>=ini[i]&&m<ini[i]+l[i].t.pausa.dur;
  const vazia=i=>{
    for(let m=ini[i];m<ini[i]+l[i].t.pausa.dur;m+=15)
      if(!gente.some(j=>j!==i&&l[j].t.ini<=m&&m<l[j].t.fim&&!emPausa(j,m)))return true;
    return false;
  };
  const custo=()=>{
    let c=0;
    for(const i of mexe){
      c+=Math.abs(ini[i]-l[i].t.pausa.ini)/30+(vazia(i)?100:0);
      for(const j of mexe)if(j>i&&ini[i]<ini[j]+l[j].t.pausa.dur&&ini[j]<ini[i]+l[i].t.pausa.dur)c+=3;
    }
    return c;
  };
  let melhor=custo();
  for(let volta=0;volta<3;volta++)for(const i of mexe){
    let fica=ini[i];const t=l[i].t;
    for(const d of [0,30,-30,60,-60]){
      const x=t.pausa.ini+d;
      if(x<t.ini+150||x+t.pausa.dur>t.fim-60)continue;
      ini[i]=x;const c=custo();
      if(c<melhor){melhor=c;fica=x;}
    }
    ini[i]=fica;
  }
  return {pausas:ini,vazias:mexe.filter(vazia).length};
}

export function gerarMes({dias,pessoas,turnos,grupos={},balcao=[],descanso,semente=1,passos=800000,limiteMs=5000}){
  let s=(semente*2654435761)>>>0||1;
  const rnd=()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};
  const int=n=>Math.floor(rnd()*n);
  const D=dias.length,trab=c=>!!turnos[c];
  const conta=c=>!!c&&c!=='F'&&!trab(c); // férias, baixa, feriado… ocupam um dia do contrato
  const semanas=[...new Set(dias.filter(d=>d.noMes).map(d=>d.semana))];
  const diasDaSemana=semanas.map(w=>dias.map((d,i)=>d.semana===w?i:-1).filter(i=>i>=0));

  const g=pessoas.map(p=>p.fixo.map(c=>c===null?'F':c));
  const livre=pessoas.map(p=>dias.map((d,i)=>d.noMes&&p.fixo[i]===null));
  const op=pessoas.map(p=>dias.map((d,i)=>p.so[i]||p.pode));

  // Dias a trabalhar em cada semana. Semanas partidas entre dois meses contam o que já foi marcado no outro mês.
  const alvo=pessoas.map((p,k)=>diasDaSemana.map(ds=>{
    const dentro=ds.filter(i=>dias[i].noMes),fora=ds.filter(i=>!dias[i].noMes);
    const feitos=fora.filter(i=>g[k][i]);
    let q=p.quota;
    if(fora.length)q=feitos.length?p.quota-feitos.filter(i=>g[k][i]!=='F').length:Math.round(p.quota*dentro.length/7);
    q-=dentro.filter(i=>conta(g[k][i])).length;
    return Math.max(0,Math.min(q,dentro.length));
  }));

  // Turno 3 com ordem definida: distribui-se primeiro, noite a noite, à primeira pessoa da ordem que possa. Fica fechado.
  const ordem=pessoas.map((p,k)=>k).filter(k=>pessoas[k].noite!==undefined).sort((a,b)=>pessoas[a].noite-pessoas[b].noite);
  if(ordem.length){
    const doMes=(k,w)=>diasDaSemana[w].filter(i=>dias[i].noMes&&trab(g[k][i])).length;
    const pode=(k,i,max)=>{
      const l=g[k];
      if(!livre[k][i]||trab(l[i])||!op[k][i].includes('3'))return false;
      if(i&&trab(l[i-1])&&1440+turnos['3'].ini-turnos[l[i-1]].fim<descanso)return false;
      if(i<D-1&&trab(l[i+1])&&1440+turnos[l[i+1]].ini-turnos['3'].fim<descanso)return false;
      const w=semanas.indexOf(dias[i].semana);
      let n=0;for(const j of diasDaSemana[w])if(trab(l[j])||conta(l[j]))n++;
      if(n>=pessoas[k].quota)return false;
      let a=i,z=i;while(a>0&&trab(l[a-1]))a--;while(z<D-1&&trab(l[z+1]))z++;
      return z-a+1<=max;
    };
    for(let i=0;i<D;i++){
      if(!dias[i].noMes)continue;
      let tem=g.filter(l=>l[i]==='3').length;
      for(const max of [5,MAX_SEGUIDOS])for(const k of ordem)if(tem<(dias[i].precisa['3']||0)&&pode(k,i,max)){g[k][i]='3';livre[k][i]=false;tem++;}
    }
    for(const k of ordem){
      op[k]=op[k].map(o=>o.filter(c=>c!=='3'));
      alvo[k]=alvo[k].map((q,w)=>Math.max(q,doMes(k,w)));
    }
  }

  const custoPessoa=k=>{
    const l=g[k];let duro=0,c=0,seg=0,fds=0,noites=0;
    for(let i=0;i<D;i++){
      const x=l[i],t=trab(x);
      if(t){
        seg++;
        if(seg>MAX_SEGUIDOS)duro++;else if(seg>5)c+=60;
        if(i&&trab(l[i-1])){
          if(1440+turnos[x].ini-turnos[l[i-1]].fim<descanso)duro++;
          if(l[i-1]!==x)c+=60; // o mesmo turno até à folga seguinte
        }
        if(dias[i].noMes){
          if(dias[i].fds)fds++;
          if(x==='3')noites++;
          if(i&&i<D-1&&!trab(l[i-1])&&!trab(l[i+1]))c+=90;
          else if(i>1&&i<D-1&&trab(l[i-1])&&!trab(l[i-2])&&!trab(l[i+1]))c+=25;
        }
      }else{
        seg=0;
        if(dias[i].noMes&&i&&i<D-1&&trab(l[i-1])&&trab(l[i+1]))c+=90; // folgas aos pares
      }
    }
    diasDaSemana.forEach((ds,w)=>{
      let n=0;for(const i of ds)if(dias[i].noMes&&trab(l[i]))n++;
      if(n>alvo[k][w])duro+=n-alvo[k][w];else c+=220*(alvo[k][w]-n);
    });
    let livreFds=false;
    for(let i=0;i<D-1;i++)if(dias[i].fds&&dias[i+1].fds&&dias[i].noMes&&!trab(l[i])&&!trab(l[i+1]))livreFds=true;
    if(!livreFds)c+=80;
    c+=5*fds*fds;
    if(pessoas[k].noite===undefined&&pessoas[k].pode.some(x=>x!=='3'))c+=2*noites*noites;
    return [duro,c];
  };
  const memo=new Map();
  const pausasVazias=n=>{
    const cs=Object.keys(n).filter(c=>balcao.includes(c)).sort(),k=cs.map(c=>c+':'+n[c]).join();
    if(!memo.has(k))memo.set(k,planearPausas(cs.flatMap(c=>Array(n[c]).fill(c)),turnos,balcao).vazias);
    return memo.get(k);
  };
  const conta1=i=>{const n={};for(const l of g)if(trab(l[i]))n[l[i]]=(n[l[i]]||0)+1;return n;};
  const custoDia=i=>{
    if(!dias[i].noMes)return 0;
    const n=conta1(i);
    let c=400*pausasVazias(n);
    for(const t of COBRE){
      const tem=n[t]||0,q=dias[i].precisa[t]||0;
      if(tem<q)c+=(t==='3'?3000:2000)*(q-tem);
      else if(tem>q)c+=(t==='3'?3000:25)*(tem-q)**2;
    }
    for(const m in grupos){ // quem sobra vai para os dias com mais movimento
      const mov=dias[i].movimento?.[m]||0;if(!mov)continue;
      c+=300*Math.min(mov,4)/Math.max(1,grupos[m].reduce((a,t)=>a+(n[t]||0),0));
    }
    for(const t in n)if(!COBRE.includes(t))c+=8*n[t]*n[t];
    return c;
  };

  const cp=pessoas.map((_,k)=>custoPessoa(k)),cd=dias.map((_,i)=>custoDia(i));
  const mexe=[];pessoas.forEach((_,k)=>dias.forEach((_,i)=>{if(livre[k][i]&&op[k][i].length)mexe.push([k,i]);}));
  const total=()=>cp.reduce((a,x)=>a+x[0]*1e6+x[1],0)+cd.reduce((a,x)=>a+x,0);
  let atual=total(),melhor=atual,copia=g.map(l=>l.slice());

  const t0=Date.now();let frac=0;
  for(let n=0;n<passos&&mexe.length;n++){
    if(n%512===0){frac=Math.max(n/passos,(Date.now()-t0)/limiteMs);if(frac>=1)break;}
    const T=150*Math.pow(0.01,frac);
    const [k,i]=mexe[int(mexe.length)],m=[],tipo=rnd();
    const qualquer=(kk,ii)=>{const o=op[kk][ii],r=int(o.length+1);return r===o.length?'F':o[r];};
    if(tipo<.4)m.push([k,i,qualquer(k,i)]);
    else if(tipo<.65){ // trocar dois dias da mesma pessoa
      const j=i+int(13)-6;
      if(j<0||j>=D||!livre[k][j])continue;
      m.push([k,i,g[k][j]],[k,j,g[k][i]]);
    }else if(tipo<.85){ // trocar com um colega no mesmo dia
      const k2=int(pessoas.length);
      if(k2===k||!livre[k2][i])continue;
      m.push([k,i,g[k2][i]],[k2,i,g[k][i]]);
    }else if(tipo<.9){ // mudar o turno de um bloco inteiro
      if(!trab(g[k][i]))continue;
      const c=qualquer(k,i);let a=i,z=i;
      while(a>0&&trab(g[k][a-1])&&livre[k][a-1])a--;
      while(z<D-1&&trab(g[k][z+1])&&livre[k][z+1])z++;
      if(c==='F')continue;
      for(let j=a;j<=z;j++)m.push([k,j,c]);
    }else if(tipo<.95){ // trocar vários dias com um colega
      const k2=int(pessoas.length),f=2+int(6);
      if(k2===k)continue;
      for(let j=i;j<Math.min(D,i+f);j++)if(livre[k][j]&&livre[k2][j])m.push([k,j,g[k2][j]],[k2,j,g[k][j]]);
    }else{ // bloco de dias iguais
      const c=qualquer(k,i),f=2+int(4);
      for(let j=i;j<Math.min(D,i+f);j++)if(livre[k][j])m.push([k,j,c]);
    }
    if(m.some(([a,b,c])=>c!=='F'&&!op[a][b].includes(c))||m.every(([a,b,c])=>g[a][b]===c))continue;
    const ps=[...new Set(m.map(x=>x[0]))],ds=[...new Set(m.map(x=>x[1]))];
    const velho=m.map(([a,b])=>g[a][b]);
    for(const [a,b,c] of m)g[a][b]=c;
    const np=ps.map(custoPessoa),nd=ds.map(custoDia);
    let dDuro=0,dC=0;
    ps.forEach((a,z)=>{dDuro+=np[z][0]-cp[a][0];dC+=np[z][1]-cp[a][1];});
    ds.forEach((b,z)=>{dC+=nd[z]-cd[b];});
    if(dDuro<0||(dDuro===0&&(dC<=0||rnd()<Math.exp(-dC/T)))){
      ps.forEach((a,z)=>cp[a]=np[z]);ds.forEach((b,z)=>cd[b]=nd[z]);
      atual+=dDuro*1e6+dC;
      if(atual<melhor-1e-6){melhor=atual;copia=g.map(l=>l.slice());}
    }else for(let z=m.length-1;z>=0;z--)g[m[z][0]][m[z][1]]=velho[z];
  }

  const faltas=[],abaixo=[];
  dias.forEach((d,i)=>{if(d.noMes)for(const t of COBRE){
    const tem=copia.filter(l=>l[i]===t).length,q=d.precisa[t]||0;
    if(tem<q)faltas.push({dia:i,turno:t,faltam:q-tem});
  }
  if(d.noMes){
    const n={};for(const l of copia)if(trab(l[i]))n[l[i]]=(n[l[i]]||0)+1;
    const v=pausasVazias(n);if(v)faltas.push({dia:i,turno:'pausa',faltam:v});
  }});
  pessoas.forEach((p,k)=>{
    let n=0;diasDaSemana.forEach((ds,w)=>{n+=Math.max(0,alvo[k][w]-ds.filter(i=>dias[i].noMes&&trab(copia[k][i])).length);});
    if(n)abaixo.push({pessoa:p.id,dias:n});
  });
  return {grelha:copia,faltas,abaixo};
}
