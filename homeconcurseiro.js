window.Router.register('homeconcurseiro', async () => {
    const db = window.db;
    const { collection, getDocs, query, where, doc, getDoc, setDoc, updateDoc } = window.fsMethods;
    const auth = window.authMethods.getAuth();
    const userAtual = auth.currentUser;

    if (!userAtual) return '<div>Erro: Usuário não logado.</div>';

    // Estado Local
    let dadosConcurso = null;
    let disciplinasAtuais = [];
    let bateriaQuestoes = [];
    let questoesPendentes = [];
    let questaoAtual = null;
    let progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
    let disciplinaSelecionada = "";
    let chaveProgressoAtual = "";
    let somMutado = false;
    let questaoRespondidaAgora = false;
    let cargoSelecionado = null;
    let cargosDisponiveis = {};
    let todasAtividadesConcurso = [];
    let backupProgresso = null;
    let timerInterval = null;
    let tempoSegundos = 0;
    let inicioQuestaoTimestamp = 0;
    let modoRelogio = null;
    let tempoLimiteSegundos = 0;
    let tempoEstouradoAgora = false;
    let modoFocoAtivo = false;
    let refazendoErros = false;
    let meusFeedbacks = [];
    let dicaSwipeTimer = null;
    let dispararDicaNaEntrada = false;

    const getAudioCtx = () => {
        if (!window.audioCtxApp) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) window.audioCtxApp = new AudioCtx();
        }
        if (window.audioCtxApp && window.audioCtxApp.state === 'suspended') {
            window.audioCtxApp.resume();
        }
        return window.audioCtxApp;
    };

    const tocarSom = (tipo) => {
        if (somMutado) return;
        try {
            const ctx = getAudioCtx();
            if (!ctx) return;

            const gain = ctx.createGain();
            gain.connect(ctx.destination);
            
            if (tipo === 'pagina') {
                const bufferSize = ctx.sampleRate * 0.15;
                const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
                const data = buffer.getChannelData(0);
                for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
                const noise = ctx.createBufferSource();
                noise.buffer = buffer;
                const filter = ctx.createBiquadFilter();
                filter.type = 'lowpass';
                filter.frequency.setValueAtTime(800, ctx.currentTime);
                filter.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.15);
                noise.connect(filter);
                filter.connect(gain);
                gain.gain.setValueAtTime(0.4, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
                noise.start(); noise.stop(ctx.currentTime + 0.15);
                return;
            }

            const osc = ctx.createOscillator();
            osc.connect(gain);
            
            if (tipo === 'acerto') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(523.25, ctx.currentTime);
                osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.1);
                gain.gain.setValueAtTime(0.1, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.00001, ctx.currentTime + 0.5);
                osc.start(); osc.stop(ctx.currentTime + 0.5);
            } else {
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(300, ctx.currentTime);
                osc.frequency.setValueAtTime(200, ctx.currentTime + 0.1);
                gain.gain.setValueAtTime(0.1, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.00001, ctx.currentTime + 0.4);
                osc.start(); osc.stop(ctx.currentTime + 0.4);
            }
        } catch(e) {}
    };

    window.toggleMute = () => {
        somMutado = !somMutado;
        const btn = document.getElementById('btn-mute-sound');
        if (somMutado) {
            btn.innerHTML = '<i class="fa-solid fa-volume-xmark"></i>';
            btn.style.color = '#ef4444';
        } else {
            btn.innerHTML = '<i class="fa-solid fa-volume-high"></i>';
            btn.style.color = '#10b981';
        }
    };

    // 1. DADOS INICIAIS
    const userInfo = window.usuarioLogado || {};
    const nomeCompleto = userInfo.nome || "Concurseiro";
    const primeiroNome = nomeCompleto.split(' ')[0];

   let acaoFecharAlerta = null;

    window.showAlertAluno = (titulo, mensagem, tipo = 'info', aoFechar = null) => {
        const modal = document.getElementById('modal-alert-aluno');
        document.getElementById('alert-title-aluno').innerText = titulo;
        document.getElementById('alert-msg-aluno').innerHTML = mensagem;
        document.getElementById('alert-icon-aluno').innerHTML = tipo === 'error' ? '<i class="fa-solid fa-circle-xmark" style="color:#ef4444; font-size:40px;"></i>' : '<i class="fa-solid fa-circle-check" style="color:#10b981; font-size:40px;"></i>';
        acaoFecharAlerta = aoFechar;
        modal.style.display = 'flex';
    };
    window.closeAlertAluno = () => {
        document.getElementById('modal-alert-aluno').style.display = 'none';
        if (acaoFecharAlerta) {
            const fn = acaoFecharAlerta;
            acaoFecharAlerta = null;
            fn();
        }
    };

    window.showConfirmAluno = (titulo, mensagem, onConfirm) => {
        const modal = document.getElementById('modal-confirm-aluno');
        document.getElementById('confirm-title-aluno').innerText = titulo;
        document.getElementById('confirm-msg-aluno').innerText = mensagem;
        modal.style.display = 'flex';
        window.pendingConfirmActionAluno = async () => { 
            await onConfirm(); 
            modal.style.display = 'none'; 
        };
    };

    window.filtrarDisciplinasPeloCargo = () => {
        const setDisciplinas = new Set();
        todasAtividadesConcurso.forEach(atv => {
            if(atv.cargoId === cargoSelecionado && atv.disciplina) {
                setDisciplinas.add(atv.disciplina);
            }
        });
        disciplinasAtuais = Array.from(setDisciplinas).sort();
    };

    const buscarDadosIniciais = async () => {
        try {
            const idConcurso = userInfo.concursoId;
            if (!idConcurso) {
                document.getElementById('estado-vazio-concurso').style.display = 'block';
                document.getElementById('view-boas-vindas').style.display = 'none';
                return;
            }

            const cacheCargoKey = `p4f_cache_cargo_${userAtual.uid}`;
            const cacheConcursoKey = `p4f_cache_concurso_${idConcurso}`;
            const cacheAtividadesKey = `p4f_cache_atividades_${idConcurso}`;

            const cargoSalvoLocal = localStorage.getItem(cacheCargoKey);
            const concursoLocal = localStorage.getItem(cacheConcursoKey);
            const atividadesLocal = localStorage.getItem(cacheAtividadesKey);

            if (concursoLocal && atividadesLocal) {
                dadosConcurso = JSON.parse(concursoLocal);
                todasAtividadesConcurso = JSON.parse(atividadesLocal);
            } else {
                const qAtividades = query(collection(db, "atividades_concursos"), where("concursoId", "==", idConcurso));
                const [docConc, snapAtividades] = await Promise.all([
                    getDoc(doc(db, "concursos", idConcurso)),
                    getDocs(qAtividades)
                ]);

                if (!docConc.exists()) {
                    document.getElementById('estado-vazio-concurso').style.display = 'block';
                    document.getElementById('view-boas-vindas').style.display = 'none';
                    return;
                }

                dadosConcurso = { id: docConc.id, ...docConc.data() };
                todasAtividadesConcurso = [];

                snapAtividades.forEach(d => {
                    todasAtividadesConcurso.push({ idOriginal: d.id, ...d.data() });
                });

                try {
                    localStorage.setItem(cacheConcursoKey, JSON.stringify(dadosConcurso));
                    localStorage.setItem(cacheAtividadesKey, JSON.stringify(todasAtividadesConcurso));
                } catch (errCache) {}
            }

            cargosDisponiveis = {};
            todasAtividadesConcurso.forEach(atv => {
                if (atv.cargoId && atv.cargoNome) {
                    cargosDisponiveis[atv.cargoId] = atv.cargoNome;
                }
            });

            if (cargoSalvoLocal) {
                cargoSelecionado = cargoSalvoLocal;
            } else {
                const docCargoSalvo = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_cargo_fixo`));
                if (docCargoSalvo.exists()) {
                    cargoSelecionado = docCargoSalvo.data().cargoId;
                    localStorage.setItem(cacheCargoKey, cargoSelecionado);
                }
            }

            const badgeCargo = document.getElementById('cargo-atual-badge');
            if (cargoSelecionado) {
                window.filtrarDisciplinasPeloCargo();
                if (badgeCargo && cargosDisponiveis[cargoSelecionado]) {
                    badgeCargo.innerHTML = `<i class="fa-solid fa-user-tie" style="margin-right: 8px;"></i>${cargosDisponiveis[cargoSelecionado]}`;
                    badgeCargo.style.cssText = "display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,0.05); padding: 12px 20px; border-radius: 12px; margin-bottom: 25px; font-size: 15px; font-weight: 700; color: #38bdf8; border: 1px solid rgba(56,189,248,0.2); width: fit-content; margin-left: auto; margin-right: auto; gap: 8px;";
                } else if (badgeCargo) {
                    badgeCargo.style.display = 'none';
                }
            } else if (badgeCargo) {
                badgeCargo.style.display = 'none';
            }

            const qFeedbacks = query(collection(db, "feedbacks_questoes"), where("usuarioId", "==", userAtual.uid), where("lido", "==", false));
            const snapF = await getDocs(qFeedbacks);
            meusFeedbacks = [];
            snapF.forEach(docF => {
                meusFeedbacks.push({ id: docF.id, ...docF.data() });
            });

            document.getElementById('box-carregando-inicial').style.display = 'none';
            document.getElementById('btn-iniciar-jornada').style.display = 'block';

        } catch (e) {
            console.error("Erro ao buscar dados:", e);
            document.getElementById('box-carregando-inicial').innerHTML = '<p style="color:#ef4444; font-size:12px;">Falha de conexão. Tente recarregar.</p>';
        }
    };

    const alunoJaFezQuestao = () => {
        if (!dadosConcurso) return false;
        if (localStorage.getItem(`p4f_fez_questao_${userAtual.uid}_${dadosConcurso.id}`) === '1') return true;
        const prefixo = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_`;
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(prefixo)) {
                try {
                    const obj = JSON.parse(localStorage.getItem(k) || '{}');
                    if (obj.totalFeitas > 0) return true;
                } catch (e) {}
            }
        }
        return false;
    };

    const atualizarCardProximoSemestre = () => {
        if (!dadosConcurso) return;
        const tituloAtual = dadosConcurso.titulo || '';
        const cardProximo = document.getElementById('card-concurso-proximo');
        const tituloLimpo = tituloAtual.toLowerCase().replace(/\s+/g, '');
        let nomeProximo = '';

        if (tituloLimpo.includes('1ºsemestre') || tituloLimpo.includes('1semestre')) {
            nomeProximo = '2º Semestre';
        } else if (tituloLimpo.includes('2ºsemestre') || tituloLimpo.includes('2semestre')) {
            nomeProximo = '3º Semestre';
        }

        if (nomeProximo && cardProximo && alunoJaFezQuestao()) {
            document.getElementById('card-proximo-nome').innerText = nomeProximo;
            cardProximo.style.display = 'block';
            window.dadosOfertaSemestre = { atual: tituloAtual, proximo: nomeProximo };
        } else if (cardProximo) {
            cardProximo.style.display = 'none';
        }
    };

    // NAVEGAÇÃO ENTRE VIEWS
    window.irParaView = (idView) => {
        document.querySelectorAll('.view-concurseiro').forEach(v => v.style.display = 'none');
        document.getElementById(idView).style.display = 'block';
        if (idView === 'view-concurso') {
            atualizarCardProximoSemestre();
        }
    };

    window.iniciarJornada = () => {
        if (!dadosConcurso) return;
        document.getElementById('card-concurso-nome').innerText = dadosConcurso.titulo || '';
        window.irParaView('view-concurso');
    };

    window.copiarPixOferta = (btn) => {
        const chave = "04152750324";
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(chave);
        } else {
            const temp = document.createElement('input');
            temp.value = chave;
            document.body.appendChild(temp);
            temp.select();
            document.execCommand('copy');
            document.body.removeChild(temp);
        }
        if (btn) {
            btn.innerHTML = '<i class="fa-solid fa-check"></i> CHAVE COPIADA!';
            btn.style.background = '#10b981';
            setTimeout(() => {
                btn.innerHTML = '<i class="fa-regular fa-copy"></i> COPIAR CHAVE PIX';
                btn.style.background = '#0f172a';
            }, 2500);
        }
    };

    window.abrirOfertaSemestre = () => {
        if (!window.dadosOfertaSemestre) return;
        const { atual, proximo } = window.dadosOfertaSemestre;
        const textoZap = encodeURIComponent(`Olá! Fiz o Pix de R$ 29,90 para garantir a revisão do ${proximo}. Segue o comprovante:`);
        const linkZap = `https://wa.me/5588999428778?text=${textoZap}`;

        const msg = `
            <div style="text-align:center;">
                <p style="color:#334155; font-size:14px; line-height:1.5; margin:0 0 12px 0;">
                    Gostou da revisão do <strong style="color:#0f172a;">${atual}</strong>? Então garanta já a sua revisão do próximo semestre (<strong style="color:#0284c7;">${proximo}</strong>)!
                </p>
                <div style="background:linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%); border:2px dashed #10b981; border-radius:14px; padding:14px; margin-bottom:14px;">
                    <div style="font-size:12px; color:#64748b; text-decoration:line-through; font-weight:700;">De R$ 69,90</div>
                    <div style="font-size:26px; color:#059669; font-weight:900; margin:2px 0;">por R$ 29,90</div>
                    <div style="display:inline-block; background:#ef4444; color:#fff; font-size:10px; font-weight:800; padding:4px 10px; border-radius:99px; margin-top:4px; text-transform:uppercase;">Até o dia 12 de dezembro</div>
                </div>
                <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:12px; padding:12px; margin-bottom:14px;">
                    <div style="font-size:11px; color:#64748b; font-weight:800; text-transform:uppercase; margin-bottom:4px;">Chave Pix (CPF)</div>
                    <div style="font-size:15px; color:#0f172a; font-weight:900; letter-spacing:0.5px; margin-bottom:2px;">04152750324</div>
                    <div style="font-size:12px; color:#475569; font-weight:700; margin-bottom:10px;">Favorecido: Rafael Alves da Silva</div>
                    <button type="button" onclick="window.copiarPixOferta(this)" style="background:#0f172a; color:#fff; border:none; padding:10px 14px; border-radius:8px; font-size:12px; font-weight:800; cursor:pointer; width:100%;">
                        <i class="fa-regular fa-copy"></i> COPIAR CHAVE PIX
                    </button>
                </div>
                <p style="color:#475569; font-size:12px; margin:0 0 10px 0; font-weight:600;">Após o pagamento, envie o comprovante no WhatsApp para liberar o acesso:</p>
                <a href="${linkZap}" target="_blank" style="display:flex; align-items:center; justify-content:center; gap:8px; background:#25d366; color:#fff; text-decoration:none; padding:13px; border-radius:12px; font-size:14px; font-weight:800;">
                    <i class="fa-brands fa-whatsapp" style="font-size:18px;"></i> ENVIAR COMPROVANTE (88) 99942-8778
                </a>
            </div>
        `;
        window.showAlertAluno("Oferta Especial", msg, "info");
    };

    window.verificarCargo = () => {
        if (cargoSelecionado) {
            window.abrirDisciplinas();
        } else {
            window.abrirTelaCargos();
        }
    };

    window.abrirTelaCargos = () => {
        const container = document.getElementById('lista-cargos');
        const chavesCargos = Object.keys(cargosDisponiveis);
        
        if (chavesCargos.length === 0) {
            container.innerHTML = '<p style="color:#64748b; font-size:13px; text-align:center;">Nenhuma questão ou cargo encontrado para este concurso ainda.</p>';
        } else {
            container.innerHTML = chavesCargos.map(idCargo => `
                <div class="card-disciplina" onclick="window.salvarCargoFixo('${idCargo}')">
                    <div class="icone-disc"><i class="fa-solid fa-user-tie"></i></div>
                    <div class="nome-disc">${cargosDisponiveis[idCargo]}</div>
                    <i class="fa-solid fa-chevron-right seta-disc"></i>
                </div>
            `).join('');
        }
        window.irParaView('view-cargos');
    };

   window.salvarCargoFixo = (idCargo) => {
        window.showConfirmAluno("Confirmar Escolha?", "ATENÇÃO: Após escolher este cargo, você NÃO poderá mudar depois. Tem certeza?", () => {
            cargoSelecionado = idCargo;
            localStorage.setItem(`p4f_cache_cargo_${userAtual.uid}`, idCargo);
            window.filtrarDisciplinasPeloCargo();
            window.abrirDisciplinas();
            
            setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_cargo_fixo`), { 
                cargoId: idCargo, 
                dataEscolha: Date.now() 
            }).catch(() => {
                console.log("Falha ao salvar no banco, mas salvo em cache local");
            });
        });
    };

    window.abrirDisciplinas = () => {
        const container = document.getElementById('lista-disciplinas');
        const favCacheKey = `p4f_favs_${userAtual.uid}_${dadosConcurso.id}`;
        const globFavs = JSON.parse(localStorage.getItem(favCacheKey) || '{}');
        const temFavoritas = Object.keys(globFavs).length > 0;

        const repCacheKey = `p4f_reps_${userAtual.uid}_${dadosConcurso.id}`;
        const globReps = JSON.parse(localStorage.getItem(repCacheKey) || '{}');
        const temReportadas = Object.keys(globReps).length > 0;

        const jaAbriuFav = localStorage.getItem(`p4f_ja_abriu_favs_${userAtual.uid}`);

        let htmlExtras = '';

        if (temFavoritas) {
            if (!jaAbriuFav) {
                htmlExtras += `
                    <div class="card-disciplina" onclick="window.abrirFavoritas()" style="border-color: #eab308; background: #fefce8;">
                        <div class="icone-disc" style="background: #eab308; color: #fff;"><i class="fa-solid fa-star"></i></div>
                        <div class="nome-disc" style="color: #ca8a04;">QUESTÕES FAVORITAS</div>
                        <i class="fa-solid fa-chevron-right seta-disc" style="color: #eab308;"></i>
                    </div>
                `;
            } else {
                htmlExtras += `
                    <div class="card-disciplina" onclick="window.abrirFavoritas()">
                        <div class="icone-disc" style="background: #fefce8; color: #ca8a04;"><i class="fa-solid fa-star"></i></div>
                        <div class="nome-disc">QUESTÕES FAVORITAS</div>
                        <i class="fa-solid fa-chevron-right seta-disc"></i>
                    </div>
                `;
            }
        }

        if (temReportadas) {
            htmlExtras += `
                <div class="card-disciplina" onclick="window.abrirReportadas()" style="border-color: #ef4444; background: #fef2f2;">
                    <div class="icone-disc" style="background: #ef4444; color: #fff;"><i class="fa-solid fa-triangle-exclamation"></i></div>
                    <div class="nome-disc" style="color: #b91c1c;">QUESTÕES REPORTADAS</div>
                    <i class="fa-solid fa-chevron-right seta-disc" style="color: #ef4444;"></i>
                </div>
            `;
        }

        if (meusFeedbacks.length > 0) {
            htmlExtras += `
                <div class="card-disciplina" onclick="window.abrirFeedbacksAluno()" style="border-color: #10b981; background: #ecfdf5;">
                    <div class="icone-disc" style="background: #10b981; color: #fff;"><i class="fa-solid fa-comment-dots"></i></div>
                    <div class="nome-disc" style="color: #065f46;">VOCÊ TEM ${meusFeedbacks.length} FEEDBACK(S)!</div>
                    <i class="fa-solid fa-chevron-right seta-disc" style="color: #10b981;"></i>
                </div>
            `;
        }

        let htmlDisciplinas = '';

        if (disciplinasAtuais.length === 0) {
            htmlDisciplinas = '<p style="color:#64748b; font-size:13px; text-align:center;">Nenhuma disciplina cadastrada para este cargo ainda.</p>';
        } else {
            htmlDisciplinas = disciplinasAtuais.map(disc => `
                <div class="card-disciplina" onclick="window.abrirQuestoesDisciplina('${disc}')">
                    <div class="icone-disc"><i class="fa-solid fa-book-open"></i></div>
                    <div class="nome-disc">${disc}</div>
                    <i class="fa-solid fa-chevron-right seta-disc"></i>
                </div>
            `).join('');
        }
        
        container.innerHTML = htmlDisciplinas + htmlExtras;
        window.irParaView('view-disciplinas');
    };

    window.abrirFavoritas = async () => {
        localStorage.setItem(`p4f_ja_abriu_favs_${userAtual.uid}`, "sim");
        disciplinaSelecionada = "FAVORITAS";
        dispararDicaNaEntrada = true;
        document.getElementById('loader-questoes').style.display = 'flex';
        window.irParaView('view-questoes');

        try {
            const favCacheKey = `p4f_favs_${userAtual.uid}_${dadosConcurso.id}`;
            let globFavs = JSON.parse(localStorage.getItem(favCacheKey) || '{}');
            
            try {
                const docFav = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_global_favs`));
                if (docFav.exists() && docFav.data().favoritas) {
                    globFavs = { ...docFav.data().favoritas, ...globFavs };
                    localStorage.setItem(favCacheKey, JSON.stringify(globFavs));
                }
            } catch (e) {
                console.log("Usando apenas favoritos do cache local.");
            }

            bateriaQuestoes = [];
            todasAtividadesConcurso.forEach(data => {
                if (data.cargoId === cargoSelecionado && data.questoes) {
                    data.questoes.forEach((qItem, idx) => {
                        const qId = `${data.idOriginal}_${idx}`;
                        if (globFavs[qId]) {
                            bateriaQuestoes.push({ idQ: qId, ...qItem, originalData: data });
                        }
                    });
                }
            });

            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_favoritas_session`;
            progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
            progressoUsuario.favoritas = globFavs;
            localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));

            questoesPendentes = bateriaQuestoes.slice();
            document.getElementById('loader-questoes').style.display = 'none';

            if (bateriaQuestoes.length === 0) {
                window.showAlertAluno("Lista Vazia", "Você ainda não favoritou nenhuma questão deste cargo.", "info");
                window.abrirDisciplinas();
            } else {
                carregarProximaQuestao();
                document.getElementById('q-concurso-nome').innerText = "FAVORITAS";
            }
        } catch (e) { 
            console.error(e);
            document.getElementById('loader-questoes').style.display = 'none';
        }
    };

    window.abrirReportadas = async () => {
        disciplinaSelecionada = "REPORTADAS";
        dispararDicaNaEntrada = true;
        document.getElementById('loader-questoes').style.display = 'flex';
        window.irParaView('view-questoes');

        try {
            const repCacheKey = `p4f_reps_${userAtual.uid}_${dadosConcurso.id}`;
            let globReps = JSON.parse(localStorage.getItem(repCacheKey) || '{}');
            try {
                const docRep = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_global_reps`));
                if (docRep.exists() && docRep.data().reportadas) {
                    globReps = { ...docRep.data().reportadas, ...globReps };
                    localStorage.setItem(repCacheKey, JSON.stringify(globReps));
                }
            } catch (e) {
                console.log("Usando cache local.");
            }

            bateriaQuestoes = [];
            todasAtividadesConcurso.forEach(data => {
                if (data.cargoId === cargoSelecionado && data.questoes) {
                    data.questoes.forEach((qItem, idx) => {
                        const qId = `${data.idOriginal}_${idx}`;
                        if (globReps[qId]) {
                            bateriaQuestoes.push({ idQ: qId, ...qItem, originalData: data });
                        }
                    });
                }
            });

            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_reportadas_session`;
            progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
            localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));

            questoesPendentes = bateriaQuestoes.slice();
            document.getElementById('loader-questoes').style.display = 'none';

            if (bateriaQuestoes.length === 0) {
                window.showAlertAluno("Lista Vazia", "Você ainda não reportou nenhuma questão deste cargo.", "info");
                window.abrirDisciplinas();
            } else {
                carregarProximaQuestao();
                document.getElementById('q-concurso-nome').innerText = "REPORTADAS";
            }
        } catch (e) { 
            console.error(e);
            document.getElementById('loader-questoes').style.display = 'none';
        }
    };

   window.abrirQuestoesDisciplina = async (disciplina) => {
        disciplinaSelecionada = disciplina;
        chaveProgressoAtual = disciplina;
        dispararDicaNaEntrada = true;
        document.getElementById('area-resolucao').style.display = 'none';
        document.getElementById('fim-disciplina').style.display = 'none';
        document.getElementById('loader-questoes').style.display = 'flex';
        window.irParaView('view-questoes');

        try {
            // 1. Usa o array puxado no início, filtrando por disciplina e cargo escolhido
            bateriaQuestoes = [];
            todasAtividadesConcurso.forEach(data => {
                if (data.disciplina === disciplina && data.cargoId === cargoSelecionado) {
                    if (data.questoes) {
                        data.questoes.forEach((qItem, idx) => {
                            bateriaQuestoes.push({
                                idQ: `${data.idOriginal}_${idx}`,
                                ...qItem
                            });
                        });
                    }
                }
            });

            // 2. Busca progresso do aluno nesta disciplina com cache local
            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${disciplina}`;
            const progressoSalvoLocal = localStorage.getItem(cacheProgKey);
            
            if (progressoSalvoLocal) {
                progressoUsuario = JSON.parse(progressoSalvoLocal);
                if(!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
            } else {
                const docProgresso = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${disciplina}`));
                if (docProgresso.exists()) {
                    progressoUsuario = docProgresso.data();
                    if(!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
                } else {
                    progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
                }
                localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
            }

            // 3. Filtra apenas as que não foram resolvidas
            questoesPendentes = bateriaQuestoes.filter(q => !progressoUsuario.resolvidas[q.idQ]);
            
            document.getElementById('loader-questoes').style.display = 'none';

            if (questoesPendentes.length === 0) {
                document.getElementById('fim-disciplina').style.display = 'flex';
                document.getElementById('area-resolucao').style.display = 'none';
            } else {
                // Embaralha as pendentes para vir aleatório
                questoesPendentes = questoesPendentes.sort(() => Math.random() - 0.5);
                carregarProximaQuestao();
            }

        } catch (e) {
            console.error("Erro ao carregar questões:", e);
        }
    };

    window.abrirModalFiltroDisciplina = () => {
        const modal = document.getElementById('modal-filtro-disciplina');
        const selectDisc = document.getElementById('select-filtro-disciplina');
        selectDisc.innerHTML = '<option value="TODAS">Todas as Disciplinas</option>';
        
        disciplinasAtuais.forEach(disc => {
            const opt = document.createElement('option');
            opt.value = disc;
            opt.innerText = disc;
            if (disc === disciplinaSelecionada) opt.selected = true;
            selectDisc.appendChild(opt);
        });
        modal.style.display = 'flex';
    };

    window.iniciarFiltroPorDisciplina = () => {
        const discSelecionada = document.getElementById('select-filtro-disciplina').value;
        document.getElementById('modal-filtro-disciplina').style.display = 'none';
        
        if (discSelecionada === 'TODAS') {
            window.abrirTodasQuestoesMisturadas();
        } else {
            window.abrirQuestoesDisciplina(discSelecionada);
        }
    };

window.abrirTodasQuestoesMisturadas = async () => {
        disciplinaSelecionada = "MISTURADO";
        chaveProgressoAtual = "MISTURADO";
        dispararDicaNaEntrada = true;
        document.getElementById('area-resolucao').style.display = 'none';
        document.getElementById('fim-disciplina').style.display = 'none';
        document.getElementById('loader-questoes').style.display = 'flex';
        window.irParaView('view-questoes');

        try {
            bateriaQuestoes = [];
            todasAtividadesConcurso.forEach(data => {
                if (data.cargoId === cargoSelecionado && data.questoes) {
                    data.questoes.forEach((qItem, idx) => {
                        bateriaQuestoes.push({ idQ: `${data.idOriginal}_${idx}`, ...qItem });
                    });
                }
            });

            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${chaveProgressoAtual}`;
            const progressoSalvoLocal = localStorage.getItem(cacheProgKey);
            
            if (progressoSalvoLocal) {
                progressoUsuario = JSON.parse(progressoSalvoLocal);
                if (!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
            } else {
                const docProgresso = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${chaveProgressoAtual}`));                if (docProgresso.exists()) {
                    progressoUsuario = docProgresso.data();
                    if (!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
                } else {
                    progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
                }
                localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
            }

            questoesPendentes = bateriaQuestoes.filter(q => !progressoUsuario.resolvidas[q.idQ]);
            document.getElementById('loader-questoes').style.display = 'none';

            if (questoesPendentes.length === 0) {
                document.getElementById('fim-disciplina').style.display = 'flex';
                document.getElementById('area-resolucao').style.display = 'none';
            } else {
                questoesPendentes = questoesPendentes.sort(() => Math.random() - 0.5);
                carregarProximaQuestao();
                document.getElementById('q-concurso-nome').innerText = "MISTURADO";
            }
        } catch (e) { console.error(e); }
    };

    window.abrirModalFiltroAssunto = () => {
        const modal = document.getElementById('modal-filtro-assunto');
        const selectAssunto = document.getElementById('select-filtro-assunto');
        selectAssunto.innerHTML = '<option value="TODOS">Todos os Assuntos</option>';

        let assuntosEncontrados = new Set();
        todasAtividadesConcurso.forEach(data => {
            let pertenceADisciplina = (disciplinaSelecionada === "MISTURADO") || (data.disciplina === disciplinaSelecionada);
            if (data.cargoId === cargoSelecionado && pertenceADisciplina && data.assunto) {
                assuntosEncontrados.add(data.assunto);
            }
        });

        Array.from(assuntosEncontrados).sort().forEach(assunto => {
            const opt = document.createElement('option');
            opt.value = assunto;
            opt.innerText = assunto;
            selectAssunto.appendChild(opt);
        });

        modal.style.display = 'flex';
    };

    window.iniciarFiltroPorAssunto = async () => {
        const assuntoEscolhido = document.getElementById('select-filtro-assunto').value;
        document.getElementById('modal-filtro-assunto').style.display = 'none';

        if (assuntoEscolhido === 'TODOS') {
            if (disciplinaSelecionada === "MISTURADO") {
                window.abrirTodasQuestoesMisturadas();
            } else {
                window.abrirQuestoesDisciplina(disciplinaSelecionada);
            }
            return;
        }

        document.getElementById('area-resolucao').style.display = 'none';
        document.getElementById('fim-disciplina').style.display = 'none';
        document.getElementById('loader-questoes').style.display = 'flex';
        window.irParaView('view-questoes');

        try {
            bateriaQuestoes = [];
            todasAtividadesConcurso.forEach(data => {
                let pertenceADisciplina = (disciplinaSelecionada === "MISTURADO") || (data.disciplina === disciplinaSelecionada);
                if (data.cargoId === cargoSelecionado && pertenceADisciplina && data.assunto === assuntoEscolhido && data.questoes) {
                    data.questoes.forEach((qItem, idx) => {
                        bateriaQuestoes.push({ idQ: `${data.idOriginal}_${idx}`, ...qItem });
                    });
                }
            });

           const safeAssuntoKey = assuntoEscolhido.replace(/[^a-zA-Z0-9]/g, '_');
            chaveProgressoAtual = `${disciplinaSelecionada}_${safeAssuntoKey}`;
            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${chaveProgressoAtual}`;
            const progressoSalvoLocal = localStorage.getItem(cacheProgKey);
            
            if (progressoSalvoLocal) {
                progressoUsuario = JSON.parse(progressoSalvoLocal);
                if (!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
            } else {
                const docProgresso = await getDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${chaveProgressoAtual}`));
                if (docProgresso.exists()) {
                    progressoUsuario = docProgresso.data();
                    if (!progressoUsuario.resolvidas) progressoUsuario.resolvidas = {};
                } else {
                    progressoUsuario = { resolvidas: {}, acertos: 0, erros: 0, totalFeitas: 0 };
                }
                localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
            }

            questoesPendentes = bateriaQuestoes.filter(q => !progressoUsuario.resolvidas[q.idQ]);
            document.getElementById('loader-questoes').style.display = 'none';

            if (questoesPendentes.length === 0) {
                document.getElementById('fim-disciplina').style.display = 'flex';
                document.getElementById('area-resolucao').style.display = 'none';
            } else {
                questoesPendentes = questoesPendentes.sort(() => Math.random() - 0.5);
                carregarProximaQuestao();
                document.getElementById('q-concurso-nome').innerText = assuntoEscolhido.substring(0, 15) + (assuntoEscolhido.length > 15 ? '...' : '');
            }
        } catch (e) { console.error(e); }
    };

    const formatarTempo = (seg) => {
        const m = Math.floor(seg / 60).toString().padStart(2, '0');
        const s = (seg % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    };

    const pararIntervaloRelogio = () => {
        if (timerInterval) {
            clearInterval(timerInterval);
            timerInterval = null;
        }
    };

    const iniciarContagemQuestao = () => {
        pararIntervaloRelogio();
        const display = document.getElementById('display-timer');
        const texto = document.getElementById('texto-timer');
        const btn = document.getElementById('btn-timer');
        if (!display || !texto || !modoRelogio) return;

        display.classList.remove('relogio-verde', 'relogio-vermelho', 'tempo-estourado');
        const cardQ = document.getElementById('card-questao-atual');
        if (cardQ) cardQ.classList.remove('card-tempo-estourado');

        if (modoRelogio === 'cronometro') {
            tempoSegundos = 0;
            texto.innerText = '00:00';
            display.classList.add('relogio-verde');
            display.style.display = 'flex';
            if (btn) btn.style.color = '#10b981';

            timerInterval = setInterval(() => {
                tempoSegundos++;
                texto.innerText = formatarTempo(tempoSegundos);
            }, 1000);
        } else if (modoRelogio === 'temporizador') {
            tempoEstouradoAgora = false;
            tempoSegundos = tempoLimiteSegundos;
            texto.innerText = formatarTempo(tempoSegundos);
            display.classList.add('relogio-vermelho');
            display.style.display = 'flex';
            if (btn) btn.style.color = '#ef4444';

            timerInterval = setInterval(() => {
                tempoSegundos--;
                if (tempoSegundos <= 0) {
                    tempoSegundos = 0;
                    tempoEstouradoAgora = true;
                    texto.innerText = '00:00';
                    pararIntervaloRelogio();
                    display.classList.add('tempo-estourado');
                    const cardAtual = document.getElementById('card-questao-atual');
                    if (cardAtual) cardAtual.classList.add('card-tempo-estourado');
                    tocarSom('erro');
                } else {
                    texto.innerText = formatarTempo(tempoSegundos);
                }
            }, 1000);
        }
    };

    window.abrirMenuRelogio = () => {
        document.getElementById('modal-escolha-relogio').style.display = 'flex';
    };

    window.abrirModalCronometro = () => {
        document.getElementById('modal-escolha-relogio').style.display = 'none';
        document.getElementById('modal-menu-cronometro').style.display = 'flex';
    };

    window.explicarCronometro = () => {
        document.getElementById('modal-menu-cronometro').style.display = 'none';
        window.showAlertAluno(
            "Como funciona o Tempo Médio?",
            "O seu tempo em cada questão já é contabilizado automaticamente para os gráficos (diário, semanal, mensal e anual). Aqui você escolhe apenas se deseja deixar o relógio verde visível na tela ou oculto para manter o foco. Ele reinicia automaticamente a cada nova questão.",
            "info",
            () => {
                document.getElementById('modal-menu-cronometro').style.display = 'flex';
            }
        );
    };

    window.ativarCronometro = () => {
        document.getElementById('modal-menu-cronometro').style.display = 'none';
        modoRelogio = 'cronometro';
        iniciarContagemQuestao();
    };

    window.abrirModalTemporizador = () => {
        document.getElementById('modal-escolha-relogio').style.display = 'none';
        document.getElementById('modal-menu-temporizador').style.display = 'flex';
    };

    window.explicarTemporizador = () => {
        document.getElementById('modal-menu-temporizador').style.display = 'none';
        window.showAlertAluno(
            "Como funciona o Temporizador?",
            "Você define um tempo limite por questão. O relógio vermelho faz a contagem regressiva e reinicia automaticamente a cada nova questão. Se o tempo zerar, ele avisa piscando e tocando um som, mas você ainda pode concluir a resposta.",
            "info",
            () => {
                document.getElementById('modal-menu-temporizador').style.display = 'flex';
            }
        );
    };

    window.abrirConfigTemporizador = () => {
        document.getElementById('modal-menu-temporizador').style.display = 'none';
        document.getElementById('input-tempo-minutos').value = '';
        document.getElementById('modal-config-temporizador').style.display = 'flex';
    };

    window.selecionarTempoPreset = (minutos) => {
        document.getElementById('input-tempo-minutos').value = minutos;
    };

    window.confirmarTemporizador = () => {
        const valor = parseInt(document.getElementById('input-tempo-minutos').value, 10);
        if (!valor || valor < 1) {
            window.showAlertAluno("Tempo inválido", "Escolha uma das opções ou digite um tempo a partir de 1 minuto.", "error");
            return;
        }
        tempoLimiteSegundos = valor * 60;
        modoRelogio = 'temporizador';
        document.getElementById('modal-config-temporizador').style.display = 'none';
        iniciarContagemQuestao();
    };

    window.desativarRelogio = () => {
        pararIntervaloRelogio();
        modoRelogio = null;
        document.getElementById('modal-menu-cronometro').style.display = 'none';
        document.getElementById('modal-menu-temporizador').style.display = 'none';
        const display = document.getElementById('display-timer');
        const btn = document.getElementById('btn-timer');
        if (display) {
            display.style.display = 'none';
            display.classList.remove('relogio-verde', 'relogio-vermelho', 'tempo-estourado');
        }
        const cardAtual = document.getElementById('card-questao-atual');
        if (cardAtual) cardAtual.classList.remove('card-tempo-estourado');
        if (btn) btn.style.color = '#64748b';
    };

    window.toggleFavorito = () => {
        if (!questaoAtual) return;
        const idQ = questaoAtual.idQ;
        if (!progressoUsuario.favoritas) progressoUsuario.favoritas = {};
        
        const favCacheKey = `p4f_favs_${userAtual.uid}_${dadosConcurso.id}`;
        let globFavs = JSON.parse(localStorage.getItem(favCacheKey) || '{}');

        if (progressoUsuario.favoritas[idQ]) {
            delete progressoUsuario.favoritas[idQ];
            delete globFavs[idQ];
            document.getElementById('btn-fav-q').style.color = '#64748b';
        } else {
            progressoUsuario.favoritas[idQ] = true;
            globFavs[idQ] = true;
            document.getElementById('btn-fav-q').style.color = '#eab308';
            localStorage.removeItem(`p4f_ja_abriu_favs_${userAtual.uid}`);
        }
        
        const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`;
        localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
        setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`), progressoUsuario, { merge: true });

        localStorage.setItem(favCacheKey, JSON.stringify(globFavs));
        setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_global_favs`), { favoritas: globFavs }, { merge: true });
    };

    window.senhaCaptchaGerada = "";

    window.gerarSenhaCaptcha = () => {
        const min = "abcdefghijklmnopqrstuvwxyz";
        const mai = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        const num = "0123456789";
        let temp = [
            min[Math.floor(Math.random() * min.length)],
            mai[Math.floor(Math.random() * mai.length)],
            min[Math.floor(Math.random() * min.length)],
            mai[Math.floor(Math.random() * mai.length)],
            num[Math.floor(Math.random() * num.length)],
            num[Math.floor(Math.random() * num.length)],
            num[Math.floor(Math.random() * num.length)],
            num[Math.floor(Math.random() * num.length)]
        ];
        temp.sort(() => Math.random() - 0.5);
        return temp.join('');
    };

    let etapaReporteAtual = 1;

    const desenharCaptchaCanvas = (codigo) => {
        const canvas = document.getElementById('canvas-captcha-rep');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 4; i++) {
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.25)';
            ctx.beginPath();
            ctx.moveTo(Math.random() * canvas.width, Math.random() * canvas.height);
            ctx.lineTo(Math.random() * canvas.width, Math.random() * canvas.height);
            ctx.stroke();
        }

        ctx.font = '900 24px monospace';
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(codigo.split('').join(' '), canvas.width / 2, canvas.height / 2);
    };

    const mostrarEtapaReporte = (num) => {
        etapaReporteAtual = num;
        for (let i = 1; i <= 7; i++) {
            const el = document.getElementById(`rep-step-${i}`);
            if (el) el.style.display = (i === num) ? 'block' : 'none';
        }
        const ind = document.getElementById('rep-indicador-etapa');
        if (ind) ind.innerText = `Etapa ${num} de 7`;
    };

    window.avancarEtapaReporte = (proxima) => {
        if (etapaReporteAtual === 1 && !document.getElementById('rep-q1').value) {
            window.showAlertAluno("Campo Obrigatório", "Selecione qual o erro principal.", "error");
            return;
        }
        if (etapaReporteAtual === 2 && !document.getElementById('rep-q2').value) {
            window.showAlertAluno("Campo Obrigatório", "Informe se o enunciado está claro.", "error");
            return;
        }
        if (etapaReporteAtual === 3 && !document.getElementById('rep-q3').value) {
            window.showAlertAluno("Campo Obrigatório", "Informe se as alternativas estão condizentes.", "error");
            return;
        }
        if (etapaReporteAtual === 4 && !document.getElementById('rep-q4').value) {
            window.showAlertAluno("Campo Obrigatório", "Informe se verificou a legislação/fonte.", "error");
            return;
        }
        if (etapaReporteAtual === 5 && !document.getElementById('rep-form-desc').value.trim()) {
            window.showAlertAluno("Campo Obrigatório", "Descreva o erro antes de avançar.", "error");
            return;
        }
        if (etapaReporteAtual === 6) {
            const nome = document.getElementById('rep-form-nome').value.trim();
            const email = document.getElementById('rep-form-email').value.trim();
            const tel = document.getElementById('rep-form-tel').value.trim();
            if (!nome || !email || !tel) {
                window.showAlertAluno("Campos Incompletos", "Preencha seu nome, e-mail e telefone.", "error");
                return;
            }
        }
        mostrarEtapaReporte(proxima);
        if (proxima === 7) {
            desenharCaptchaCanvas(window.senhaCaptchaGerada);
        }
    };

    window.voltarEtapaReporte = (anterior) => {
        mostrarEtapaReporte(anterior);
    };

    window.abrirModalReporte = () => {
        if (!questaoAtual) {
            window.showAlertAluno("Erro", "Nenhuma questão carregada para reportar.", "error");
            return;
        }
        
        window.senhaCaptchaGerada = window.gerarSenhaCaptcha();

        document.getElementById('rep-q1').value = '';
        document.getElementById('rep-q2').value = '';
        document.getElementById('rep-q3').value = '';
        document.getElementById('rep-q4').value = '';
        document.getElementById('rep-form-desc').value = '';
        document.getElementById('rep-form-nome').value = '';
        document.getElementById('rep-form-tel').value = '';
        document.getElementById('rep-form-email').value = '';
        document.getElementById('rep-form-senha').value = '';
        document.getElementById('rep-form-senha-conf').value = '';
        
        mostrarEtapaReporte(1);
        document.getElementById('modal-reportar-erro').style.display = 'flex';
    };

    window.enviarReporte = async () => {
        if (!questaoAtual) return;
        
        const q1 = document.getElementById('rep-q1').value;
        const q2 = document.getElementById('rep-q2').value;
        const q3 = document.getElementById('rep-q3').value;
        const q4 = document.getElementById('rep-q4').value;
        const desc = document.getElementById('rep-form-desc').value.trim();
        const nome = document.getElementById('rep-form-nome').value.trim();
        const tel = document.getElementById('rep-form-tel').value.trim();
        const email = document.getElementById('rep-form-email').value.trim();
        const senha = document.getElementById('rep-form-senha').value.trim();
        const senhaConf = document.getElementById('rep-form-senha-conf').value.trim();

        if(!q1 || !q2 || !q3 || !q4 || !desc || !nome || !tel || !email || !senha || !senhaConf) {
            window.showAlertAluno("Campos Incompletos", "Você precisa preencher TODOS os campos para registrar o chamado.", "error");
            return;
        }

        if(senha !== senhaConf) {
            window.showAlertAluno("Erro de Segurança", "As senhas digitadas não coincidem.", "error");
            return;
        }

        if (senha !== window.senhaCaptchaGerada) {
            window.showAlertAluno("Senha Inválida", "A senha digitada não confere com o código de segurança mostrado no quadro.", "error");
            return;
        }

        const descFinal = `Tipo: ${q1} | Enunciado claro? ${q2} | Alt erradas? ${q3} | Fonte? ${q4}\n\nMotivo: ${desc}\n\nPor: ${nome} (${email} / ${tel})`;
        
        document.getElementById('modal-reportar-erro').style.display = 'none';
        
        try {
            const reportId = `${userAtual.uid}_${questaoAtual.idQ}_${Date.now()}`;
            const discCorreta = questaoAtual.originalData ? questaoAtual.originalData.disciplina : (questaoAtual.disciplina || disciplinaSelecionada);
            await setDoc(doc(db, "reportes_questoes", reportId), {
                usuarioId: userAtual.uid,
                questaoId: questaoAtual.idQ,
                concursoId: dadosConcurso.id,
                disciplina: discCorreta,
                descricao: descFinal,
                data: Date.now()
            });
            
            const repCacheKey = `p4f_reps_${userAtual.uid}_${dadosConcurso.id}`;
            let globReps = JSON.parse(localStorage.getItem(repCacheKey) || '{}');
            globReps[questaoAtual.idQ] = true;
            localStorage.setItem(repCacheKey, JSON.stringify(globReps));
            
            await setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_global_reps`), { reportadas: globReps }, { merge: true });

            window.showAlertAluno("Reporte Enviado", "Obrigado! Seu registro formal foi aberto. Nossa equipe vai analisar essa questão.");
        } catch(e) {
            window.showAlertAluno("Erro", "Falha ao enviar reporte. Tente novamente.", "error");
            console.error(e);
        }
    };

    const carregarProximaQuestao = () => {
        const ehModoRevisao = (disciplinaSelecionada === "FAVORITAS" || disciplinaSelecionada === "REPORTADAS" || (typeof disciplinaSelecionada === 'string' && disciplinaSelecionada.startsWith("REVISAO_")));

        if (questoesPendentes.length === 0) {
            if (ehModoRevisao) {
                questoesPendentes = bateriaQuestoes.slice();
                if(questoesPendentes.length === 0) return;
            } else {
                const erradas = bateriaQuestoes.filter(q => progressoUsuario.resolvidas[q.idQ] && !progressoUsuario.resolvidas[q.idQ].acertou);
                
                if (erradas.length > 0 && !refazendoErros) {
                    refazendoErros = true;
                    questoesPendentes = erradas.sort(() => Math.random() - 0.5);
                    questoesPendentes.forEach(q => delete progressoUsuario.resolvidas[q.idQ]);
                } else {
                    document.getElementById('fim-disciplina').style.display = 'flex';
                    document.getElementById('area-resolucao').style.display = 'none';
                    return;
                }
            }
        }

        questaoRespondidaAgora = false;
        questaoAtual = questoesPendentes[0];
        
        if (ehModoRevisao) {
            questaoRespondidaAgora = true;
            pararIntervaloRelogio();
        } else {
            inicioQuestaoTimestamp = Date.now();
            if (modoRelogio) {
                iniciarContagemQuestao();
            }
        }
        
        document.getElementById('fim-disciplina').style.display = 'none';
        document.getElementById('area-resolucao').style.display = 'block';
        
        if (ehModoRevisao) {
            if (disciplinaSelecionada.startsWith("REVISAO_")) {
                document.getElementById('q-concurso-nome').innerText = "VISUALIZANDO";
            } else {
                document.getElementById('q-concurso-nome').innerText = disciplinaSelecionada;
            }
        } else {
            document.getElementById('q-concurso-nome').innerText = dadosConcurso.titulo;
        }
        
        const favIconColor = (progressoUsuario.favoritas && progressoUsuario.favoritas[questaoAtual.idQ]) ? '#eab308' : '#64748b';
        const btnFav = document.getElementById('btn-fav-q');
        if (btnFav) btnFav.style.color = favIconColor;
        
        let headerQuestaoAdicional = '';
        if (ehModoRevisao) {
            const statusQ = progressoUsuario.resolvidas[questaoAtual.idQ];
            let tagStatus = "REVISÃO";
            let corStatus = "#eab308";
            if (statusQ) {
                if (statusQ.acertou) { tagStatus = "ACERTOU"; corStatus = "#10b981"; }
                else { tagStatus = "ERROU"; corStatus = "#ef4444"; }
            }
            headerQuestaoAdicional = `<span style="display: inline-block; padding: 2px 10px; background: ${corStatus}; color: #fff; border-radius: 6px; font-size: 11px; font-weight: 800; margin-left: 8px;">${tagStatus}</span>`;
        } else if (refazendoErros) {
            headerQuestaoAdicional = `<span style="display: inline-block; padding: 2px 10px; background: #ef4444; color: #fff; border-radius: 6px; font-size: 11px; font-weight: 800; margin-left: 8px;">REFAZENDO ERROS</span>`;
        }

        const progTotal = ehModoRevisao ? (bateriaQuestoes.length - questoesPendentes.length + 1) : (progressoUsuario.totalFeitas + 1);
        document.getElementById('q-progresso').innerText = `${progTotal} / ${bateriaQuestoes.length}`;
        
        let numQuestaoVisual = progTotal;
        if (ehModoRevisao && questaoAtual.idQ) {
            numQuestaoVisual = parseInt(questaoAtual.idQ.split('_')[1]) + 1;
        }
        
        const containerQuestao = document.getElementById('render-questao-aqui');
        const letras = ['A', 'B', 'C', 'D', 'E'];
        
        let htmlAlternativas = letras.filter(opt => questaoAtual.opcoes[opt]).map(opt => {
            let estilonExtra = "";
            let iconeExtra = `<i class="fa-solid fa-circle-check alt-icone" style="margin-left: auto; color: transparent; transition: 0.2s;"></i>`;
            
            if (ehModoRevisao) {
                if (opt === questaoAtual.correta.toUpperCase()) {
                    estilonExtra = "border: 1px solid #10b981; background: #ecfdf5;";
                    iconeExtra = `<i class="fa-solid fa-circle-check alt-icone" style="margin-left: auto; color: #10b981;"></i>`;
                } else {
                    estilonExtra = "opacity: 0.7; cursor: default;";
                }
            }
            
            return `
                <div id="alt-${opt}" onclick="${ehModoRevisao ? '' : `window.responderQuestao('${opt}')`}" style="position: relative; display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-radius: 10px; font-size: 13px; border: 1px solid #cbd5e1; background: #fff; cursor: ${ehModoRevisao ? 'default' : 'pointer'}; transition: 0.2s; ${estilonExtra}">
                    <span class="alt-letra" style="font-weight: 800; color: ${ehModoRevisao && opt === questaoAtual.correta.toUpperCase() ? '#10b981' : '#64748b'}; width: 20px;">${opt})</span>
                    <span class="alt-texto" style="color: ${ehModoRevisao && opt === questaoAtual.correta.toUpperCase() ? '#065f46' : '#334155'}; font-weight: ${ehModoRevisao && opt === questaoAtual.correta.toUpperCase() ? '700' : '500'};">${questaoAtual.opcoes[opt]}</span>
                    ${iconeExtra}
                </div>
            `;
        }).join('');

        let displayExp = 'none';
        let textoExpHtml = '';
        if (ehModoRevisao) {
            displayExp = 'block';
            let textoExp = questaoAtual.explicacao ? questaoAtual.explicacao.replace(/\n/g, '<br>') : `Gabarito Correto: ${questaoAtual.correta.toUpperCase()}`;
            textoExpHtml = `
                <div style="color: #334155; line-height: 1.6; font-size: 14px;">${textoExp}</div>
            `;
        }

containerQuestao.innerHTML = `
            <div id="card-questao-atual" style="background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; margin-bottom: 25px; box-shadow: 0 4px 15px rgba(0,0,0,0.03);">
                <div style="margin-bottom: 10px; display: flex; align-items: center;">
                    <span style="display: inline-block; padding: 2px 10px; background: #0f172a; color: #fff; border-radius: 6px; font-size: 11px; font-weight: 800;">QUESTÃO ${numQuestaoVisual}</span>
                    ${headerQuestaoAdicional}
                </div>
                <p style="font-weight: 600; color: #1e293b; font-size: 14px; line-height: 1.6; margin-bottom: 15px;">${questaoAtual.enunciado.replace(/\n/g, '<br>')}</p>
                <div id="q-explicacao" style="display: ${displayExp}; margin-bottom: 15px; padding: 15px; border-radius: 8px; font-size: 13px; color: #475569; background: #f8fafc; border: 2px solid #e2e8f0;">${textoExpHtml}</div>
                <div style="display: grid; gap: 8px;">
                    ${htmlAlternativas}
                </div>
            </div>
        `;

        const placar = document.querySelector('.placar-stats');
        if (!ehModoRevisao || (disciplinaSelecionada === "FAVORITAS" || disciplinaSelecionada === "REPORTADAS")) {
            if (placar) placar.style.display = 'flex';
            atualizarPlacarEstatisticas();
            if(ehModoRevisao) questoesPendentes.shift();
        } else {
            if (placar) placar.style.display = 'none';
            questoesPendentes.shift();
        }

        if (dicaSwipeTimer) {
            clearTimeout(dicaSwipeTimer);
            dicaSwipeTimer = null;
        }
        const dicaEl = document.getElementById('dica-swipe-mobile');
        const cardQAtual = document.getElementById('card-questao-atual');

        if (dispararDicaNaEntrada) {
            dispararDicaNaEntrada = false;
            if (dicaEl) {
                dicaEl.classList.remove('dica-swipe-ativa');
                dicaEl.style.display = 'none';
            }
            if (cardQAtual) {
                cardQAtual.classList.remove('papel-enrolando-esq');
            }

            if (window.innerWidth < 769 && dadosConcurso) {
                const chaveDica = `p4f_dica_swipe_${userAtual.uid}_${dadosConcurso.id}`;
                const vezesEntradas = parseInt(localStorage.getItem(chaveDica) || '0', 10);
                if (vezesEntradas < 5 && dicaEl) {
                    localStorage.setItem(chaveDica, String(vezesEntradas + 1));
                    dicaEl.style.display = 'flex';
                    void dicaEl.offsetWidth;
                    dicaEl.classList.add('dica-swipe-ativa');
                    if (cardQAtual) {
                        cardQAtual.classList.add('papel-enrolando-esq');
                    }
                    dicaSwipeTimer = setTimeout(() => {
                        dicaEl.classList.remove('dica-swipe-ativa');
                        if (cardQAtual) {
                            cardQAtual.classList.remove('papel-enrolando-esq');
                        }
                        setTimeout(() => {
                            if (!dicaEl.classList.contains('dica-swipe-ativa')) {
                                dicaEl.style.display = 'none';
                            }
                        }, 450);
                    }, 4200);
                }
            }
        }
    };

    const atualizarPlacarEstatisticas = () => {
        document.getElementById('stat-feitas').innerText = progressoUsuario.totalFeitas;
        document.getElementById('stat-acertos').innerText = progressoUsuario.acertos;
        document.getElementById('stat-erros').innerText = progressoUsuario.erros;
        const porcentagem = progressoUsuario.totalFeitas > 0 ? Math.round((progressoUsuario.acertos / progressoUsuario.totalFeitas) * 100) : 0;
        document.getElementById('stat-pct').innerText = `${porcentagem}%`;
    };

    window.abrirModoRevisao = (tipo) => {
        const chavesResolvidas = Object.keys(progressoUsuario.resolvidas || {});
        if (chavesResolvidas.length === 0 && tipo !== 'grafico') {
            window.showAlertAluno("Aviso", "Nenhuma questão resolvida ainda.", "info");
            return;
        }

        if (tipo === 'grafico') {
            const containerLista = document.getElementById('lista-revisao-conteudo');
            const tituloRevisao = document.getElementById('titulo-revisao');
            tituloRevisao.innerText = 'Gráficos';

            const histKey = `p4f_hist_tempo_${userAtual.uid}_${dadosConcurso.id}`;
            const obterRegistrosTempo = () => JSON.parse(localStorage.getItem(histKey) || '[]');

            window.renderizarGraficoFiltrado = (filtroD) => {
                let tAcertos = 0;
                let tErros = 0;
                let tFeitas = 0;
                
                if (filtroD === 'TODAS') {
                    const chavesBuscar = [...disciplinasAtuais, 'MISTURADO'];
                    chavesBuscar.forEach(cx => {
                        const str = localStorage.getItem(`p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${cx}`);
                        if (str) {
                            const obj = JSON.parse(str);
                            tAcertos += (obj.acertos || 0);
                            tErros += (obj.erros || 0);
                            tFeitas += (obj.totalFeitas || 0);
                        }
                    });
                } else {
                    const str = localStorage.getItem(`p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${filtroD}`);
                    if (str) {
                        const obj = JSON.parse(str);
                        tAcertos = (obj.acertos || 0);
                        tErros = (obj.erros || 0);
                        tFeitas = (obj.totalFeitas || 0);
                    }
                }

                const boxG = document.getElementById('container-desenho-grafico');
                if (!boxG) return;
                
                if (tFeitas === 0) {
                    boxG.innerHTML = '<p style="text-align:center; color:#64748b; font-size:14px; padding:20px;">Nenhuma questão resolvida neste filtro.</p>';
                    return;
                }

                const pctA = Math.round((tAcertos / tFeitas) * 100);
                const pctE = 100 - pctA;
                
                boxG.innerHTML = `
                    <div style="display:flex; flex-direction:column; align-items:center; padding:20px 10px;">
                        <div style="width: 200px; height: 200px; border-radius: 50%; background: conic-gradient(#10b981 0% ${pctA}%, #ef4444 ${pctA}% 100%); margin-bottom: 25px; box-shadow: 0 4px 15px rgba(0,0,0,0.08);"></div>
                        <div style="display:flex; gap:30px; width:100%; justify-content:center;">
                            <div style="text-align:center;">
                                <div style="width:16px; height:16px; background:#10b981; border-radius:4px; display:inline-block; margin-bottom:5px;"></div>
                                <div style="font-size:18px; font-weight:900; color:#0f172a;">${pctA}%</div>
                                <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase;">Acertos (${tAcertos})</div>
                            </div>
                            <div style="text-align:center;">
                                <div style="width:16px; height:16px; background:#ef4444; border-radius:4px; display:inline-block; margin-bottom:5px;"></div>
                                <div style="font-size:18px; font-weight:900; color:#0f172a;">${pctE}%</div>
                                <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase;">Erros (${tErros})</div>
                            </div>
                        </div>
                    </div>
                `;
            };

            const filtrarPorPeriodo = (lista, periodo) => {
                const agora = new Date();
                const inicioHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).getTime();
                if (periodo === 'diario') return lista.filter(r => r.data >= inicioHoje);
                if (periodo === 'semanal') return lista.filter(r => r.data >= inicioHoje - (6 * 86400000));
                if (periodo === 'mensal') return lista.filter(r => r.data >= inicioHoje - (29 * 86400000));
                return lista.filter(r => r.data >= inicioHoje - (364 * 86400000));
            };

            window.renderizarGraficoTempo = (modo, periodo) => {
                const area = document.getElementById('conteudo-grafico-tempo');
                if (!area) return;

                document.querySelectorAll('.btn-periodo').forEach(b => {
                    b.classList.remove('ativo-verde', 'ativo-vermelho');
                    if (b.dataset.periodo === periodo) {
                        b.classList.add(modo === 'cronometro' ? 'ativo-verde' : 'ativo-vermelho');
                    }
                });

                const todos = obterRegistrosTempo().filter(r => r.modo === modo);
                const filtrados = filtrarPorPeriodo(todos, periodo);

                if (filtrados.length === 0) {
                    area.innerHTML = '<p style="text-align:center; color:#64748b; font-size:14px; padding:25px;">Nenhum registro neste período ainda.</p>';
                    return;
                }

                if (modo === 'cronometro') {
                    const totalSeg = filtrados.reduce((acc, r) => acc + (r.segundos || 0), 0);
                    const mediaSeg = Math.round(totalSeg / filtrados.length);

                    const grupos = {};
                    filtrados.forEach(r => {
                        let chave = '';
                        const d = new Date(r.data);
                        if (periodo === 'diario') {
                            chave = r.disciplina || 'Geral';
                        } else if (periodo === 'semanal') {
                            chave = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
                        } else if (periodo === 'mensal') {
                            const sem = Math.ceil(d.getDate() / 7);
                            chave = `Semana ${sem}`;
                        } else {
                            chave = d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
                        }
                        if (!grupos[chave]) grupos[chave] = { soma: 0, qtd: 0 };
                        grupos[chave].soma += (r.segundos || 0);
                        grupos[chave].qtd += 1;
                    });

                    const itens = Object.keys(grupos).map(k => ({
                        label: k,
                        media: Math.round(grupos[k].soma / grupos[k].qtd),
                        qtd: grupos[k].qtd
                    }));
                    const maxMedia = Math.max(...itens.map(i => i.media), 1);

                    const htmlBarras = itens.map(i => {
                        const pct = Math.max(8, Math.round((i.media / maxMedia) * 100));
                        return `
                            <div class="barra-linha">
                                <div class="barra-topo">
                                    <span>${i.label} (${i.qtd}q)</span>
                                    <span style="color:#10b981;">${formatarTempo(i.media)} / q</span>
                                </div>
                                <div class="barra-trilha">
                                    <div class="barra-fill-verde" style="width:${pct}%;"></div>
                                </div>
                            </div>
                        `;
                    }).join('');

                    area.innerHTML = `
                        <div class="resumo-tempo-grid">
                            <div class="resumo-tempo-card">
                                <div class="resumo-tempo-val" style="color:#10b981;">${formatarTempo(mediaSeg)}</div>
                                <div class="resumo-tempo-lbl">Média / Questão</div>
                            </div>
                            <div class="resumo-tempo-card">
                                <div class="resumo-tempo-val">${filtrados.length}</div>
                                <div class="resumo-tempo-lbl">Questões</div>
                            </div>
                            <div class="resumo-tempo-card">
                                <div class="resumo-tempo-val">${formatarTempo(totalSeg)}</div>
                                <div class="resumo-tempo-lbl">Tempo Total</div>
                            </div>
                        </div>
                        <div class="barras-box">${htmlBarras}</div>
                    `;
                } else {
                    const noPrazo = filtrados.filter(r => !r.estourou).length;
                    const estouradas = filtrados.length - noPrazo;
                    const pctOk = Math.round((noPrazo / filtrados.length) * 100);
                    const pctEst = 100 - pctOk;

                    if (periodo === 'diario') {
                        area.innerHTML = `
                            <div class="resumo-tempo-grid">
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#10b981;">${pctOk}%</div>
                                    <div class="resumo-tempo-lbl">No Prazo</div>
                                </div>
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#10b981;">${noPrazo}</div>
                                    <div class="resumo-tempo-lbl">Dentro</div>
                                </div>
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#ef4444;">${estouradas}</div>
                                    <div class="resumo-tempo-lbl">Estouradas</div>
                                </div>
                            </div>
                            <div style="display:flex; flex-direction:column; align-items:center; padding:15px 10px; background:#fff; border-radius:14px; border:1px solid #e2e8f0;">
                                <div style="width: 180px; height: 180px; border-radius: 50%; background: conic-gradient(#10b981 0% ${pctOk}%, #ef4444 ${pctOk}% 100%); margin-bottom: 18px;"></div>
                                <div style="display:flex; gap:24px; font-size:12px; font-weight:800;">
                                    <span style="color:#10b981;">No prazo: ${pctOk}%</span>
                                    <span style="color:#ef4444;">Estouradas: ${pctEst}%</span>
                                </div>
                            </div>
                        `;
                    } else {
                        const grupos = {};
                        filtrados.forEach(r => {
                            const d = new Date(r.data);
                            let chave = '';
                            if (periodo === 'semanal') {
                                chave = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
                            } else if (periodo === 'mensal') {
                                chave = `Semana ${Math.ceil(d.getDate() / 7)}`;
                            } else {
                                chave = d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' });
                            }
                            if (!grupos[chave]) grupos[chave] = { ok: 0, est: 0 };
                            if (r.estourou) grupos[chave].est += 1;
                            else grupos[chave].ok += 1;
                        });

                        const htmlBarras = Object.keys(grupos).map(k => {
                            const g = grupos[k];
                            const tot = g.ok + g.est;
                            const pOk = Math.round((g.ok / tot) * 100);
                            const pEst = 100 - pOk;
                            return `
                                <div class="barra-linha">
                                    <div class="barra-topo">
                                        <span>${k}</span>
                                        <span><strong style="color:#10b981;">${g.ok} ok</strong> / <strong style="color:#ef4444;">${g.est} est.</strong></span>
                                    </div>
                                    <div class="barra-trilha">
                                        <div class="barra-fill-verde" style="width:${pOk}%;"></div>
                                        <div class="barra-fill-vermelho" style="width:${pEst}%;"></div>
                                    </div>
                                </div>
                            `;
                        }).join('');

                        area.innerHTML = `
                            <div class="resumo-tempo-grid">
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#10b981;">${pctOk}%</div>
                                    <div class="resumo-tempo-lbl">No Prazo</div>
                                </div>
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#10b981;">${noPrazo}</div>
                                    <div class="resumo-tempo-lbl">Dentro</div>
                                </div>
                                <div class="resumo-tempo-card">
                                    <div class="resumo-tempo-val" style="color:#ef4444;">${estouradas}</div>
                                    <div class="resumo-tempo-lbl">Estouradas</div>
                                </div>
                            </div>
                            <div class="barras-box">${htmlBarras}</div>
                        `;
                    }
                }
            };

            window.trocarAbaGraficos = (aba) => {
                document.querySelectorAll('.aba-graf-btn').forEach(b => {
                    b.classList.toggle('ativa', b.dataset.aba === aba);
                });

                const areaAba = document.getElementById('area-aba-graficos');
                if (aba === 'aproveitamento') {
                    let opts = '<option value="TODAS">TODAS AS DISCIPLINAS</option>';
                    disciplinasAtuais.forEach(d => {
                        const sel = (disciplinaSelecionada === d) ? 'selected' : '';
                        opts += `<option value="${d}" ${sel}>${d}</option>`;
                    });
                    areaAba.innerHTML = `
                        <div style="margin-bottom: 20px;">
                            <label style="font-size:12px; font-weight:700; color:#64748b; display:block; margin-bottom:8px;">Filtrar Aproveitamento:</label>
                            <select id="sel-filtro-grafico" onchange="window.renderizarGraficoFiltrado(this.value)" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 14px; font-weight: 600; outline: none; background: #fff;">
                                ${opts}
                            </select>
                        </div>
                        <div id="container-desenho-grafico"></div>
                    `;
                    const inicioFiltro = (disciplinasAtuais.includes(disciplinaSelecionada)) ? disciplinaSelecionada : 'TODAS';
                    window.renderizarGraficoFiltrado(inicioFiltro);
                } else {
                    const textoAviso = aba === 'cronometro'
                        ? 'Estes dados computam automaticamente o tempo de todas as questões respondidas, mesmo com o relógio oculto.'
                        : 'Estes dados computam todas as questões respondidas com o temporizador ativado em todas as disciplinas deste concurso.';

                    areaAba.innerHTML = `
                        <p style="font-size: 12px; color: #64748b; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; margin-bottom: 14px; line-height: 1.4;">${textoAviso}</p>
                        <div class="filtros-periodo">
                            <button class="btn-periodo" data-periodo="diario" onclick="window.renderizarGraficoTempo('${aba}', 'diario')">Diário</button>
                            <button class="btn-periodo" data-periodo="semanal" onclick="window.renderizarGraficoTempo('${aba}', 'semanal')">Semanal</button>
                            <button class="btn-periodo" data-periodo="mensal" onclick="window.renderizarGraficoTempo('${aba}', 'mensal')">Mensal</button>
                            <button class="btn-periodo" data-periodo="anual" onclick="window.renderizarGraficoTempo('${aba}', 'anual')">Anual</button>
                        </div>
                        <div id="conteudo-grafico-tempo"></div>
                    `;
                    window.renderizarGraficoTempo(aba, 'diario');
                }
            };

            containerLista.innerHTML = `
                <div class="abas-graficos">
                    <button class="aba-graf-btn ativa" data-aba="aproveitamento" onclick="window.trocarAbaGraficos('aproveitamento')">Aproveitamento</button>
                    <button class="aba-graf-btn" data-aba="cronometro" onclick="window.trocarAbaGraficos('cronometro')">Tempo Médio</button>
                    <button class="aba-graf-btn" data-aba="temporizador" onclick="window.trocarAbaGraficos('temporizador')">Temporizador</button>
                </div>
                <div id="area-aba-graficos"></div>
            `;

            window.trocarAbaGraficos('aproveitamento');
            window.irParaView('view-revisao');
        } else if (tipo === 'erros') {
            window.refazerTodasErradas();
        } else {
            let origBateria = bateriaQuestoes.slice();
            let filtradas = [];
            origBateria.forEach(q => {
                const res = progressoUsuario.resolvidas[q.idQ];
                if (res) {
                    if (tipo === 'todas') filtradas.push(q);
                    if (tipo === 'acertos' && res.acertou) filtradas.push(q);
                }
            });

            if (filtradas.length === 0) {
                window.showAlertAluno("Aviso", "Nenhuma questão encontrada para este filtro.", "info");
                return;
            }

            disciplinaSelecionada = "REVISAO_" + tipo.toUpperCase();
            bateriaQuestoes = filtradas;
            questoesPendentes = bateriaQuestoes.slice();

            document.getElementById('loader-questoes').style.display = 'flex';
            document.getElementById('area-resolucao').style.display = 'none';
            document.getElementById('fim-disciplina').style.display = 'none';
            
            setTimeout(() => {
                document.getElementById('loader-questoes').style.display = 'none';
                carregarProximaQuestao();
            }, 300);
        }
    };

    window.refazerTodasErradas = () => {
        const erradas = bateriaQuestoes.filter(q => progressoUsuario.resolvidas[q.idQ] && !progressoUsuario.resolvidas[q.idQ].acertou);
        if (erradas.length === 0) {
            window.showAlertAluno("Excelente!", "Você não tem nenhuma questão errada para refazer nesta lista.", "info");
            return;
        }
        
        refazendoErros = true;
        questoesPendentes = erradas.sort(() => Math.random() - 0.5);
        
        questoesPendentes.forEach(q => {
            delete progressoUsuario.resolvidas[q.idQ];
            progressoUsuario.erros--;
            progressoUsuario.totalFeitas--;
        });
        
        const chaveSalvar = chaveProgressoAtual || disciplinaSelecionada;
        const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${chaveSalvar}`;
        localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
        setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${chaveSalvar}`), progressoUsuario, { merge: true });

        atualizarPlacarEstatisticas();
        document.getElementById('loader-questoes').style.display = 'flex';
        document.getElementById('area-resolucao').style.display = 'none';
        
        setTimeout(() => {
            document.getElementById('loader-questoes').style.display = 'none';
            carregarProximaQuestao();
        }, 300);
    };

    window.refazerQuestaoUnica = (idQ) => {
        const questao = bateriaQuestoes.find(q => q.idQ === idQ);
        if(!questao) return;

        refazendoErros = true;
        questoesPendentes = [questao];
        
        delete progressoUsuario.resolvidas[idQ];
        progressoUsuario.erros--;
        progressoUsuario.totalFeitas--;
        
        const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`;
        localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
        setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`), progressoUsuario, { merge: true });
        
        atualizarPlacarEstatisticas();
        carregarProximaQuestao();
        window.irParaView('view-questoes');
    };

    window.refazerQuestaoUnica = (idQ) => {
        const questao = bateriaQuestoes.find(q => q.idQ === idQ);
        if(!questao) return;

        refazendoErros = true;
        questoesPendentes = [questao];
        
        delete progressoUsuario.resolvidas[idQ];
        progressoUsuario.erros--;
        progressoUsuario.totalFeitas--;
        
        const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`;
        localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
        setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${disciplinaSelecionada}`), progressoUsuario, { merge: true });
        
        atualizarPlacarEstatisticas();
        carregarProximaQuestao();
        window.irParaView('view-questoes');
    };

   window.responderQuestao = async (letraSelecionada) => {
        if (questaoRespondidaAgora) return;
        questaoRespondidaAgora = true;
        pararIntervaloRelogio();

        const cardAtual = document.getElementById('card-questao-atual');
        if (cardAtual) cardAtual.classList.remove('card-tempo-estourado');
        const displayTimer = document.getElementById('display-timer');
        if (displayTimer) displayTimer.classList.remove('tempo-estourado');

        const histKey = `p4f_hist_tempo_${userAtual.uid}_${dadosConcurso.id}`;
        const histAtual = JSON.parse(localStorage.getItem(histKey) || '[]');
        const agoraMs = Date.now();
        const tempoRealGasto = inicioQuestaoTimestamp > 0
            ? Math.max(1, Math.round((agoraMs - inicioQuestaoTimestamp) / 1000))
            : tempoSegundos;

        histAtual.push({
            modo: 'cronometro',
            disciplina: disciplinaSelecionada,
            segundos: tempoRealGasto,
            estourou: false,
            data: agoraMs
        });

        if (modoRelogio === 'temporizador') {
            const tempoTemp = tempoEstouradoAgora
                ? tempoLimiteSegundos
                : Math.max(0, tempoLimiteSegundos - tempoSegundos);

            histAtual.push({
                modo: 'temporizador',
                disciplina: disciplinaSelecionada,
                segundos: tempoTemp,
                estourou: tempoEstouradoAgora,
                data: agoraMs
            });
        }

        localStorage.setItem(histKey, JSON.stringify(histAtual));
        if (histAtual.length % 10 === 0) {
            setDoc(
                doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_hist_tempo`),
                { registros: histAtual },
                { merge: true }
            ).catch(() => {});
        }

        const correta = questaoAtual.correta.toUpperCase();
        const acertou = letraSelecionada === correta;

        const aplicarEstilo = (letra, ehCorreta, marcadaPeloAluno) => {
            const el = document.getElementById(`alt-${letra}`);
            if (!el) return;
            
            if (ehCorreta) {
                el.style.border = "1px solid #10b981";
                el.style.background = "#ecfdf5";
                el.querySelector('.alt-letra').style.color = "#10b981";
                el.querySelector('.alt-texto').style.color = "#065f46";
                el.querySelector('.alt-texto').style.fontWeight = "700";
                el.querySelector('.alt-icone').style.color = "#10b981";
            } else if (marcadaPeloAluno && !ehCorreta) {
                el.style.border = "1px solid #ef4444";
                el.style.background = "#fef2f2";
                el.querySelector('.alt-letra').style.color = "#ef4444";
                el.querySelector('.alt-texto').style.color = "#ef4444";
                el.querySelector('.alt-icone').classList.remove('fa-circle-check');
                el.querySelector('.alt-icone').classList.add('fa-circle-xmark');
                el.querySelector('.alt-icone').style.color = "#ef4444";
            }
        };

        // Toca o som primeiro para resposta imediata
        tocarSom(acertou ? 'acerto' : 'erro');

        if (acertou) {
            aplicarEstilo(letraSelecionada, true, true);
            progressoUsuario.acertos++;
        } else {
            aplicarEstilo(letraSelecionada, false, true); 
            aplicarEstilo(correta, true, false); 
            progressoUsuario.erros++;
        }

        progressoUsuario.totalFeitas++;
        progressoUsuario.resolvidas[questaoAtual.idQ] = { acertou, data: Date.now() };

        const expBox = document.getElementById('q-explicacao');
        let textoExp = questaoAtual.explicacao ? questaoAtual.explicacao.replace(/\n/g, '<br>') : `Gabarito Correto: ${correta}`;

        expBox.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span style="font-size: 11px; font-weight: 900; color: #0369a1; background: #e0f2fe; padding: 4px 10px; border-radius: 6px;">EXPLICAÇÃO</span>
            </div>
            <div style="color: #334155; line-height: 1.6; font-size: 14px;">${textoExp}</div>
        `;

        expBox.style.background = '#f8fafc';
        expBox.style.border = '2px solid #e2e8f0';
        expBox.style.display = 'block';

        atualizarPlacarEstatisticas();

       try {
            const chaveSalvar = chaveProgressoAtual || disciplinaSelecionada;
            const cacheProgKey = `p4f_prog_${userAtual.uid}_${dadosConcurso.id}_${chaveSalvar}`;
            localStorage.setItem(cacheProgKey, JSON.stringify(progressoUsuario));
            localStorage.setItem(`p4f_fez_questao_${userAtual.uid}_${dadosConcurso.id}`, '1');

            if (progressoUsuario.totalFeitas % 10 === 0 || questoesPendentes.length <= 1) {
                const refDoc = doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_${chaveSalvar}`);
                setDoc(refDoc, progressoUsuario, { merge: true });
            }
        } catch(e) {}

        // Remove da fila
        questoesPendentes.shift();
    };

    window.avancarPosResposta = () => {
        if (!questaoRespondidaAgora) return;
        carregarProximaQuestao();
    };

    let touchstartX = 0;
    let touchstartY = 0;
    let touchendX = 0;
    let arrastandoQuestao = false;

    const checkSwipe = () => {
        const container = document.getElementById('render-questao-aqui');
        const diffX = touchendX - touchstartX;

        if (diffX < -60 && questaoRespondidaAgora) {
            if (window.innerWidth < 769 && container) {
                tocarSom('pagina');
                container.style.transition = 'transform 0.25s ease-in, opacity 0.25s ease-in';
                container.style.transform = 'translate(-100%, 0)';
                container.style.opacity = '0';
                setTimeout(() => {
                    container.style.transition = 'none';
                    container.style.transform = 'translate(0, 0)';
                    container.style.opacity = '1';
                    window.avancarPosResposta();
                    container.style.animation = 'pageSwipeIn 0.3s forwards ease-out';
                    setTimeout(() => { container.style.animation = ''; }, 300);
                }, 250);
            } else {
                window.avancarPosResposta();
            }
        } else if (container) {
            container.style.transition = 'transform 0.25s ease-out';
            container.style.transform = 'translate(0, 0)';
        }
    };

    const blindarTexto = (texto) => {
        if (!texto) return '';
        return String(texto).replace(/[&<>'"]/g, tag => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        }[tag] || tag));
    };

    window.abrirFeedbacksAluno = () => {
        const container = document.getElementById('lista-feedbacks-aluno');
        if(meusFeedbacks.length === 0) {
            container.innerHTML = '<p style="color:#64748b; font-size:14px; text-align:center;">Nenhum feedback novo.</p>';
        } else {
            container.innerHTML = meusFeedbacks.map(fb => `
                <div style="background: #fff; padding: 20px; border-radius: 16px; border: 1px solid #e2e8f0; margin-bottom: 15px; box-shadow: 0 4px 15px rgba(0,0,0,0.02);">
                    <div style="font-size: 11px; font-weight: 800; color: #10b981; margin-bottom: 10px; text-transform: uppercase;">Resposta da Equipe</div>
                    <p style="color: #334155; font-size: 14px; line-height: 1.5; margin-bottom: 15px;">${blindarTexto(fb.respostaEquipe).replace(/\n/g, '<br>')}</p>
                    <div style="background: #f8fafc; padding: 12px; border-radius: 8px; font-size: 12px; color: #64748b; border: 1px dashed #cbd5e1; margin-bottom: 15px;">
                        <strong>Seu reporte original:</strong><br>
                        ${blindarTexto(fb.descricaoOriginal)}
                    </div>
                    <button class="btn-hc-primario" style="width: 100%; max-width: none; padding: 12px;" onclick="window.marcarFeedbackLido('${fb.id}')">OK, ENTENDI</button>
                </div>
            `).join('');
        }
        window.irParaView('view-feedbacks');
    };

    window.marcarFeedbackLido = async (idFb) => {
        try {
            const fbLido = meusFeedbacks.find(f => f.id === idFb);
            await updateDoc(doc(db, "feedbacks_questoes", idFb), { lido: true });
            meusFeedbacks = meusFeedbacks.filter(f => f.id !== idFb);
            
            if (fbLido && fbLido.questaoId) {
                const repCacheKey = `p4f_reps_${userAtual.uid}_${dadosConcurso.id}`;
                let globReps = JSON.parse(localStorage.getItem(repCacheKey) || '{}');
                delete globReps[fbLido.questaoId];
                localStorage.setItem(repCacheKey, JSON.stringify(globReps));
                setDoc(doc(db, "progresso_concurseiro", `${userAtual.uid}_${dadosConcurso.id}_global_reps`), { reportadas: globReps }, { merge: true });
            }

            window.abrirDisciplinas();
            setTimeout(() => { window.buscarDadosIniciais(); }, 1000);
        } catch(e) {
            console.error(e);
        }
    };

    clearTimeout(window.timerInicioConcurseiro);
    window.timerInicioConcurseiro = setTimeout(() => {
        if (!document.getElementById('btn-iniciar-jornada')) return;
        buscarDadosIniciais();
        
        const containerQ = document.getElementById('render-questao-aqui');
        if(containerQ) {
            containerQ.style.touchAction = 'none';

            containerQ.addEventListener('touchstart', e => {
                if (window.innerWidth >= 769) return;
                touchstartX = e.changedTouches[0].clientX;
                touchstartY = e.changedTouches[0].clientY;
                arrastandoQuestao = false;
                containerQ.style.transition = 'none';
            }, {passive: true});

            containerQ.addEventListener('touchmove', e => {
                if (window.innerWidth >= 769) return;
                const moveX = e.changedTouches[0].clientX - touchstartX;
                const moveY = e.changedTouches[0].clientY - touchstartY;

                if (!arrastandoQuestao && (Math.abs(moveX) > 6 || Math.abs(moveY) > 6)) {
                    arrastandoQuestao = true;
                }

                if (arrastandoQuestao) {
                    if (e.cancelable) e.preventDefault();
                    containerQ.style.transform = `translate(${moveX}px, ${moveY}px)`;
                }
            }, {passive: false});

            containerQ.addEventListener('touchend', e => {
                if (window.innerWidth >= 769) return;
                touchendX = e.changedTouches[0].clientX;
                if (arrastandoQuestao) {
                    checkSwipe();
                }
                arrastandoQuestao = false;
            }, {passive: true});
        }
    }, 150);

    return `
    <style>
       .hc-container { width: 100%; min-height: 100%; font-family: 'Plus Jakarta Sans', sans-serif; background: #f0f9ff; padding-bottom: 50px; overflow-x: hidden; box-sizing: border-box; }
        @media (min-width: 769px) { .hc-container { background: #f4f7f6; } }
        .view-concurseiro { display: none; padding: 20px; max-width: 800px; margin: 0 auto; box-sizing: border-box; }
        #render-questao-aqui { position: relative; will-change: transform; }
        
        /* HEADER TOPO */
        .hc-topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px; }
        .hc-topbar-titulo { font-size: 24px; font-weight: 900; color: #0f172a; letter-spacing: -0.5px; }
        .hc-avatar { width: 45px; height: 45px; border-radius: 50%; background: #0f172a; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 18px; }

        /* VIEW 1: BOAS VINDAS */
        #view-boas-vindas[style*="display: block"] { display: flex !important; }
        #view-boas-vindas { flex-direction: column; justify-content: center; min-height: 80vh; }
        .welcome-box { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); border-radius: 24px; padding: 40px 30px; color: white; text-align: center; box-shadow: 0 10px 25px rgba(15,23,42,0.2); margin: 0 auto; width: 100%; }
        
       @media (min-width: 769px) {
            #view-boas-vindas {
                display: none;
                align-items: center;
                justify-content: center;
                min-height: 75vh;
                max-width: 950px;
            }
            #view-boas-vindas[style*="display: block"] {
                display: flex !important;
            }
            .welcome-box {
                padding: 90px 50px;
                min-height: 550px;
                width: 100%;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
            }
            .w-icon { font-size: 65px; margin-bottom: 25px; }
            .w-title { font-size: 36px; margin-bottom: 12px; }
            .w-subtitle { font-size: 18px; margin-bottom: 35px; }
            .btn-hc-primario { padding: 18px 35px; font-size: 17px; max-width: 340px; }
        }
        .w-icon { font-size: 50px; margin-bottom: 20px; color: #38bdf8; }
        .w-title { font-size: 28px; font-weight: 900; margin-bottom: 10px; }
        .w-subtitle { font-size: 15px; color: #cbd5e1; margin-bottom: 30px; line-height: 1.5; }
        .btn-hc-primario { background: #38bdf8; color: #0f172a; border: none; padding: 16px 30px; border-radius: 14px; font-size: 16px; font-weight: 800; cursor: pointer; transition: 0.3s; width: 100%; max-width: 300px; box-shadow: 0 4px 15px rgba(56,189,248,0.3); }
        .btn-hc-primario:hover { transform: translateY(-2px); background: #0ea5e9; }

        /* VIEW 2 & 3: CONCURSO E DISCIPLINAS */
        .card-concurso-select { background: #fff; border: 2px solid #e2e8f0; border-radius: 20px; padding: 30px; text-align: center; cursor: pointer; transition: 0.3s; box-shadow: 0 4px 10px rgba(0,0,0,0.03); }
        .card-concurso-select:hover { border-color: #0f172a; transform: translateY(-3px); }
        .cc-icon { font-size: 40px; color: #0f172a; margin-bottom: 15px; }
        .cc-title { font-size: 20px; font-weight: 800; color: #0f172a; margin-bottom: 5px; text-transform: uppercase; }
        .cc-subtitle { font-size: 13px; color: #64748b; font-weight: 600; }

        .lista-disciplinas { display: grid; grid-template-columns: 1fr; gap: 8px; margin-top: 15px; }
        .card-disciplina { background: #fff; padding: 10px 14px; border-radius: 12px; display: flex; align-items: center; border: 1px solid #e2e8f0; cursor: pointer; transition: 0.2s; box-shadow: 0 2px 5px rgba(0,0,0,0.02); }
        .card-disciplina:hover { border-color: #38bdf8; background: #f0f9ff; }
        .icone-disc { width: 28px; height: 28px; background: #f1f5f9; color: #0f172a; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 12px; margin-right: 12px; }
        .nome-disc { flex: 1; font-weight: 800; color: #1e293b; font-size: 12px; text-transform: uppercase; }
        .seta-disc { color: #94a3b8; font-size: 11px; }

        /* VIEW 4: RESOLUÇÃO DE QUESTÃO */
        .q-header { display: flex; align-items: center; gap: 6px; margin-bottom: 20px; flex-wrap: nowrap; }
        .q-tag-concurso { background: #0f172a; color: white; padding: 5px 8px; border-radius: 8px; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .q-progresso-badge { font-size: 11px; font-weight: 800; color: #64748b; background: #e2e8f0; padding: 5px 8px; border-radius: 8px; white-space: nowrap; flex-shrink: 0; }
        .relogio-badge { display: none; align-items: center; gap: 4px; font-size: 11px; font-weight: 800; padding: 5px 8px; border-radius: 8px; letter-spacing: 0.3px; white-space: nowrap; flex-shrink: 0; }
        .relogio-verde { background: #ecfdf5; color: #10b981; border: 1px solid #a7f3d0; }
        .relogio-vermelho { background: #fef2f2; color: #ef4444; border: 1px solid #fecaca; }
       @keyframes piscarAlerta { 0%, 100% { background: #ef4444; color: #fff; } 50% { background: #fef2f2; color: #ef4444; } }
        .tempo-estourado { animation: piscarAlerta 0.8s infinite; }
        @keyframes piscarCardVermelho { 0%, 100% { background-color: #ffffff; border-color: #e2e8f0; } 50% { background-color: #fee2e2; border-color: #fca5a5; } }
       .card-tempo-estourado { animation: piscarCardVermelho 0.8s infinite; }
        .modal-aluno-content, .modal-aluno-content * { box-sizing: border-box; }
        .abas-graficos { display: flex; gap: 5px; margin-bottom: 18px; width: 100%; box-sizing: border-box; }
        .aba-graf-btn { flex: 1 1 auto; padding: 10px 6px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; font-size: 10px; font-weight: 700; letter-spacing: -0.2px; color: #475569; cursor: pointer; white-space: nowrap; transition: 0.2s; }
        .aba-graf-btn.ativa { background: #0f172a; color: #fff; border-color: #0f172a; }
        .filtros-periodo { display: flex; justify-content: center; align-items: center; gap: 6px; margin-bottom: 24px; width: 100%; box-sizing: border-box; }
        .btn-periodo { flex: 1; min-width: 0; padding: 8px 4px; border-radius: 8px; border: 1px solid #cbd5e1; background: #fff; font-size: 11px; font-weight: 700; color: #475569; cursor: pointer; text-align: center; white-space: nowrap; }
        .btn-periodo.ativo-verde { background: #10b981; color: #fff; border-color: #10b981; }
        .btn-periodo.ativo-vermelho { background: #ef4444; color: #fff; border-color: #ef4444; }
        .resumo-tempo-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 20px; }
        .resumo-tempo-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 8px; text-align: center; }
        .resumo-tempo-val { font-size: 16px; font-weight: 900; color: #0f172a; }
        .resumo-tempo-lbl { font-size: 10px; font-weight: 700; color: #64748b; text-transform: uppercase; margin-top: 4px; }
        .barras-box { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px; }
        .barra-linha { margin-bottom: 12px; }
        .barra-topo { display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 5px; }
        .barra-trilha { width: 100%; height: 12px; background: #f1f5f9; border-radius: 99px; overflow: hidden; display: flex; }
        .barra-fill-verde { background: #10b981; height: 100%; transition: width 0.3s; }
        .barra-fill-vermelho { background: #ef4444; height: 100%; transition: width 0.3s; }
        
        .q-actions { display: flex; justify-content: flex-end; margin-bottom: 15px; gap: 10px; }
        .btn-acao-q { background: #fff; border: 1px solid #e2e8f0; width: 40px; height: 40px; border-radius: 10px; color: #64748b; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 16px; transition: 0.2s; }
        
        .q-card-enunciado { background: #fff; padding: 25px; border-radius: 20px; box-shadow: 0 4px 15px rgba(0,0,0,0.03); border: 1px solid #f1f5f9; margin-bottom: 20px; }
        .q-texto { font-size: 16px; color: #1e293b; font-weight: 600; line-height: 1.6; }

        .q-alternativas { display: flex; flex-direction: column; gap: 12px; margin-bottom: 25px; }
        .q-alt-card { background: #fff; border: 2px solid #e2e8f0; padding: 15px; border-radius: 16px; display: flex; align-items: center; cursor: pointer; transition: 0.2s; }
        .q-alt-card:hover { border-color: #94a3b8; }
        .q-alt-letra { width: 32px; height: 32px; background: #f1f5f9; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 900; color: #0f172a; margin-right: 15px; font-size: 13px; flex-shrink: 0; }
        .q-alt-texto { font-size: 14px; font-weight: 600; color: #334155; line-height: 1.4; }

        /* Estados das Alternativas */
        .alt-correta { border-color: #10b981 !important; background: #ecfdf5 !important; }
        .alt-correta .q-alt-letra { background: #10b981 !important; color: white !important; }
        .alt-errada { border-color: #ef4444 !important; background: #fef2f2 !important; }
        .alt-errada .q-alt-letra { background: #ef4444 !important; color: white !important; }

        /* Explicação */
        .exp-box { padding: 20px; border-radius: 16px; margin-bottom: 25px; font-size: 14px; line-height: 1.5; display: none; animation: slideDown 0.3s ease; }
        .exp-verde { background: #d1fae5; color: #065f46; border: 1px solid #34d399; }
        .exp-vermelha { background: #fee2e2; color: #991b1b; border: 1px solid #f87171; }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }

        /* Placar em Botoes */
        .placar-stats { display: flex; justify-content: space-between; gap: 4px; margin-bottom: 12px; }
        .stat-btn { flex: 1; min-width: 0; background: #fff; border: 1px solid #e2e8f0; padding: 10px 2px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer; transition: 0.2s; box-shadow: 0 2px 4px rgba(0,0,0,0.02); }
        .stat-btn:hover { border-color: #cbd5e1; transform: translateY(-2px); }
        .stat-valor { font-size: 15px; font-weight: 900; color: #0f172a; }
        .stat-label { font-size: 8px; text-transform: uppercase; color: #64748b; font-weight: 800; margin-top: 4px; text-align: center; word-break: break-word; }

        /* Botão Próximo Desktop */
        .btn-proxima-desk { display: none; background: #38bdf8; color: #0f172a; border: none; padding: 16px 20px; border-radius: 14px; font-size: 15px; font-weight: 800; cursor: pointer; width: 100%; box-shadow: 0 4px 15px rgba(56,189,248,0.2); transition: 0.2s; }
        .btn-proxima-desk:hover { background: #0ea5e9; }
        
        .instrucao-swipe { display: block; text-align: center; font-size: 11px; font-weight: 700; color: #94a3b8; text-transform: uppercase; margin-top: 8px; letter-spacing: 0.5px; }

        @media (min-width: 769px) {
            .btn-proxima-desk { display: flex; justify-content: center; align-items: center; gap: 10px; }
            .instrucao-swipe { display: none; }
        }

        /* Loader */
        .loader-q { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 60vh; }
        @keyframes spinQ { to { transform: rotate(360deg); } }
        @keyframes pageSwipeOut { 0% { transform: translateX(0) scale(1) rotateY(0); opacity: 1; } 100% { transform: translateX(-100%) scale(0.95) rotateY(-20deg); opacity: 0.3; } }
        @keyframes pageSwipeIn { 0% { transform: translateX(100%) scale(0.95) rotateY(20deg); opacity: 0.3; } 100% { transform: translateX(0) scale(1) rotateY(0); opacity: 1; } }

        #dica-swipe-mobile { display: none; }
        @media (max-width: 768px) {
            #render-questao-aqui { perspective: 900px; }
            @keyframes enrolarPapelEsquerda {
                0% {
                    transform: translateX(0) rotateY(0deg) skewY(0deg);
                    box-shadow: 0 4px 15px rgba(0,0,0,0.03);
                }
                45% {
                    transform: translateX(-18px) rotateY(14deg) skewY(-2deg);
                    box-shadow: 12px 10px 24px rgba(15,23,42,0.16);
                }
                80% {
                    transform: translateX(-10px) rotateY(8deg) skewY(-1deg);
                    box-shadow: 8px 6px 16px rgba(15,23,42,0.1);
                }
                100% {
                    transform: translateX(0) rotateY(0deg) skewY(0deg);
                    box-shadow: 0 4px 15px rgba(0,0,0,0.03);
                }
            }
            .papel-enrolando-esq {
                transform-origin: left center;
                animation: enrolarPapelEsquerda 3.6s ease-in-out forwards;
            }
            @keyframes flechaSaindoEsquerda {
                0% { transform: translateX(8px); opacity: 0.3; }
                45% { transform: translateX(-18px); opacity: 1; }
                85% { transform: translateX(-34px); opacity: 0.65; }
                100% { transform: translateX(-44px); opacity: 0; }
            }
            .dica-swipe-box {
                position: fixed;
                left: 50%;
                top: 50%;
                transform: translate(-50%, -50%);
                z-index: 950;
                display: none;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 8px;
                background: rgba(15, 23, 42, 0.92);
                color: #fff;
                padding: 14px 22px;
                border-radius: 14px;
                pointer-events: none;
                opacity: 0;
                transition: opacity 0.4s ease;
                box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
            }
            .dica-swipe-box.dica-swipe-ativa {
                display: flex;
                opacity: 1;
            }
            .dica-swipe-seta {
                font-size: 24px;
                color: #38bdf8;
                animation: flechaSaindoEsquerda 1.5s ease-out infinite;
            }
            .dica-swipe-texto {
                font-size: 11px;
                font-weight: 800;
                letter-spacing: 0.3px;
                color: #f8fafc;
                text-align: center;
                white-space: nowrap;
            }
        }
        @media (min-width: 769px) {
            .dica-swipe-box { display: none !important; }
        }
        
        .modal-aluno { position:fixed; inset:0; background:rgba(15, 23, 42, 0.7); backdrop-filter:blur(4px); display:none; justify-content:center; align-items:center; z-index:9999; padding:20px; }
        .modal-aluno-content { background:#fff; width:100%; max-width:400px; border-radius:24px; padding:30px; text-align:center; box-shadow: 0 10px 25px rgba(0,0,0,0.2); }
        .btn-modal-aluno { background:#0f172a; color:#fff; border:none; padding:16px; width:100%; border-radius:14px; font-weight:800; font-size: 15px; cursor:pointer; margin-top:20px; transition: 0.2s; }
        .btn-modal-aluno:hover { transform: translateY(-2px); }
    </style>

    <div class="hc-container">
        <div id="modal-alert-aluno" class="modal-aluno"><div class="modal-aluno-content"><div id="alert-icon-aluno" style="margin-bottom:15px;"></div><h3 id="alert-title-aluno" style="color:#0f172a; margin-top:0; font-size: 22px; font-weight: 900;"></h3><div id="alert-msg-aluno" style="color:#64748b; margin-bottom:25px; line-height: 1.5;"></div><button class="btn-modal-aluno" onclick="window.closeAlertAluno()" style="margin-top:0;">OK, ENTENDI</button></div></div>
        <div id="modal-confirm-aluno" class="modal-aluno"><div class="modal-aluno-content"><div style="font-size: 40px; color: #ef4444; margin-bottom: 15px;"><i class="fa-solid fa-triangle-exclamation"></i></div><h3 id="confirm-title-aluno" style="color:#0f172a; margin-top:0; font-size: 22px; font-weight: 900;"></h3><p id="confirm-msg-aluno" style="color:#64748b; margin-bottom:25px; line-height: 1.5; font-weight: 600;"></p><div style="display:flex; flex-direction: column; gap:12px;"><button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.pendingConfirmActionAluno()">SIM, CONFIRMAR ESCOLHA</button><button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="this.closest('.modal-aluno').style.display='none'">CANCELAR</button></div></div></div>
        
        <!-- MODAL FILTRO DISCIPLINA -->
        <div id="modal-filtro-disciplina" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 35px; color: #3b82f6; margin-bottom: 10px;"><span style="font-weight:900; font-family:'Plus Jakarta Sans',sans-serif;">D</span></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900;">Filtrar por Disciplina</h3>
                <p style="color:#64748b; font-size: 13px; margin-bottom:15px;">Escolha uma disciplina específica ou misture todas.</p>
                <select id="select-filtro-disciplina" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; margin-bottom: 20px; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 14px; font-weight: 600; outline: none;"></select>
                <div style="display:flex; flex-direction: column; gap:10px;">
                    <button class="btn-modal-aluno" style="background:#3b82f6; margin-top:0;" onclick="window.iniciarFiltroPorDisciplina()">FILTRAR QUESTÕES</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="this.closest('.modal-aluno').style.display='none'">CANCELAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL FILTRO ASSUNTO -->
        <div id="modal-filtro-assunto" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 35px; color: #8b5cf6; margin-bottom: 10px;"><span style="font-weight:900; font-family:'Plus Jakarta Sans',sans-serif;">A</span></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900;">Filtrar por Assunto</h3>
                <p style="color:#64748b; font-size: 13px; margin-bottom:15px;">Escolha um assunto desta disciplina para focar.</p>
                <select id="select-filtro-assunto" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; margin-bottom: 20px; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 14px; font-weight: 600; outline: none;"></select>
                <div style="display:flex; flex-direction: column; gap:10px;">
                    <button class="btn-modal-aluno" style="background:#8b5cf6; margin-top:0;" onclick="window.iniciarFiltroPorAssunto()">FILTRAR QUESTÕES</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="this.closest('.modal-aluno').style.display='none'">CANCELAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL ESCOLHA RELOGIO -->
        <div id="modal-escolha-relogio" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 36px; color: #0f172a; margin-bottom: 12px;"><i class="fa-solid fa-clock"></i></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900; margin-bottom: 18px;">Controle de Tempo</h3>
                <div style="display:flex; flex-direction: column; gap:12px;">
                    <button class="btn-modal-aluno" style="background:#10b981; margin-top:0; font-size:13px; line-height:1.4; padding:14px;" onclick="window.abrirModalCronometro()">Tempo Médio (mostrar ou ocultar o relógio verde na tela)</button>
                    <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0; font-size:13px; line-height:1.4; padding:14px;" onclick="window.abrirModalTemporizador()">Temporizador (limitar o tempo para resolver cada questão)</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:4px;" onclick="this.closest('.modal-aluno').style.display='none'">FECHAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL MENU CRONOMETRO -->
        <div id="modal-menu-cronometro" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 36px; color: #10b981; margin-bottom: 10px;"><i class="fa-solid fa-stopwatch"></i></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900; margin-bottom: 15px;">Tempo Médio</h3>
                <div style="display:flex; flex-direction: column; gap:10px;">
                    <button class="btn-modal-aluno" style="background:#0f172a; margin-top:0;" onclick="window.explicarCronometro()">COMO FUNCIONA?</button>
                    <button class="btn-modal-aluno" style="background:#10b981; margin-top:0;" onclick="window.ativarCronometro()">MOSTRAR RELÓGIO</button>
                    <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.desativarRelogio()">OCULTAR RELÓGIO</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:4px;" onclick="this.closest('.modal-aluno').style.display='none'">VOLTAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL MENU TEMPORIZADOR -->
        <div id="modal-menu-temporizador" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 36px; color: #ef4444; margin-bottom: 10px;"><i class="fa-solid fa-hourglass-half"></i></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900; margin-bottom: 15px;">Temporizador</h3>
                <div style="display:flex; flex-direction: column; gap:10px;">
                    <button class="btn-modal-aluno" style="background:#0f172a; margin-top:0;" onclick="window.explicarTemporizador()">COMO FUNCIONA?</button>
                    <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.abrirConfigTemporizador()">ATIVAR</button>
                    <button class="btn-modal-aluno" style="background:#64748b; margin-top:0;" onclick="window.desativarRelogio()">DESATIVAR</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:4px;" onclick="this.closest('.modal-aluno').style.display='none'">VOLTAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL CONFIG TEMPORIZADOR -->
        <div id="modal-config-temporizador" class="modal-aluno">
            <div class="modal-aluno-content">
                <div style="font-size: 34px; color: #ef4444; margin-bottom: 10px;"><i class="fa-solid fa-hourglass-start"></i></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 19px; font-weight: 900;">Tempo por Questão</h3>
                <p style="color:#64748b; font-size: 13px; margin-bottom:15px; line-height:1.4;">A partir de agora, cada questão terá contagem regressiva. O tempo só começa quando você clicar em Começar.</p>
                
                <div style="display:flex; gap:8px; margin-bottom:12px;">
                    <button type="button" onclick="window.selecionarTempoPreset(1)" style="flex:1; padding:10px; border-radius:10px; border:1px solid #cbd5e1; background:#fff; font-weight:800; color:#0f172a; cursor:pointer;">1 min</button>
                    <button type="button" onclick="window.selecionarTempoPreset(2)" style="flex:1; padding:10px; border-radius:10px; border:1px solid #cbd5e1; background:#fff; font-weight:800; color:#0f172a; cursor:pointer;">2 min</button>
                    <button type="button" onclick="window.selecionarTempoPreset(3)" style="flex:1; padding:10px; border-radius:10px; border:1px solid #cbd5e1; background:#fff; font-weight:800; color:#0f172a; cursor:pointer;">3 min</button>
                </div>

                <input type="number" id="input-tempo-minutos" min="1" max="60" placeholder="Ou digite os minutos (ex: 4)" autocomplete="off" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; margin-bottom: 18px; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 14px; font-weight: 600; text-align:center; outline: none;">

                <div style="display:flex; flex-direction: column; gap:10px;">
                    <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.confirmarTemporizador()">OK, COMEÇAR</button>
                    <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="this.closest('.modal-aluno').style.display='none'">CANCELAR</button>
                </div>
            </div>
        </div>

        <!-- MODAL REPORTAR ERRO -->
        <div id="modal-reportar-erro" class="modal-aluno" onclick="if(event.target === this) this.style.display='none'">
            <div class="modal-aluno-content">
                <div style="font-size: 36px; color: #ef4444; margin-bottom: 10px;"><i class="fa-solid fa-triangle-exclamation"></i></div>
                <h3 style="color:#0f172a; margin-top:0; font-size: 20px; font-weight: 900; margin-bottom: 4px;">Reportar Questão</h3>
                <p id="rep-indicador-etapa" style="color:#64748b; font-size: 12px; font-weight: 700; margin-bottom: 18px;">Etapa 1 de 7</p>

                <div id="rep-step-1">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">1. Qual o erro principal?</p>
                    <select id="rep-q1" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; font-weight: 600; margin-bottom: 18px; outline: none; background: #fff;">
                        <option value="" disabled selected>Selecione...</option>
                        <option value="Gabarito Incorreto">Gabarito Incorreto</option>
                        <option value="Questão Desatualizada">Questão Desatualizada / Revogada</option>
                        <option value="Erro de Digitação/Formatação">Erro de Digitação/Formatação</option>
                        <option value="Múltiplas Corretas / Nenhuma Correta">Múltiplas Corretas / Nenhuma Correta</option>
                    </select>
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(2)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="this.closest('.modal-aluno').style.display='none'">CANCELAR</button>
                    </div>
                </div>

                <div id="rep-step-2" style="display:none;">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">2. O enunciado está claro?</p>
                    <select id="rep-q2" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; font-weight: 600; margin-bottom: 18px; outline: none; background: #fff;">
                        <option value="" disabled selected>Selecione...</option>
                        <option value="Sim">Sim, perfeitamente.</option>
                        <option value="Não">Não, está ambíguo ou incompleto.</option>
                    </select>
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(3)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(1)">VOLTAR</button>
                    </div>
                </div>

                <div id="rep-step-3" style="display:none;">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">3. As alternativas estão condizentes?</p>
                    <select id="rep-q3" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; font-weight: 600; margin-bottom: 18px; outline: none; background: #fff;">
                        <option value="" disabled selected>Selecione...</option>
                        <option value="Sim">Sim, fazem sentido.</option>
                        <option value="Não">Não, fogem totalmente do tema.</option>
                    </select>
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(4)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(2)">VOLTAR</button>
                    </div>
                </div>

                <div id="rep-step-4" style="display:none;">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">4. Você verificou a legislação/fonte?</p>
                    <select id="rep-q4" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; font-weight: 600; margin-bottom: 18px; outline: none; background: #fff;">
                        <option value="" disabled selected>Selecione...</option>
                        <option value="Sim">Sim, conferi antes de reportar.</option>
                        <option value="Não">Não, apenas desconfio do erro.</option>
                    </select>
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(5)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(3)">VOLTAR</button>
                    </div>
                </div>

                <div id="rep-step-5" style="display:none;">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">Descreva o erro de forma clara e curta:</p>
                    <textarea id="rep-form-desc" rows="3" autocomplete="off" placeholder="Explique brevemente o que encontrou..." style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; margin-bottom: 18px; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; outline: none; resize: none;"></textarea>
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(6)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(4)">VOLTAR</button>
                    </div>
                </div>

                <div id="rep-step-6" style="display:none;">
                    <p style="color:#0f172a; font-size: 14px; font-weight: 700; margin-bottom: 12px;">Identificação Obrigatória:</p>
                    <input type="text" id="rep-form-nome" placeholder="Nome Completo" autocomplete="off" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; margin-bottom: 10px; outline: none;">
                    <input type="email" id="rep-form-email" placeholder="E-mail de Contato" autocomplete="off" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; margin-bottom: 10px; outline: none;">
                    <input type="tel" id="rep-form-tel" placeholder="Telefone com DDD" autocomplete="off" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; margin-bottom: 18px; outline: none;">
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#ef4444; margin-top:0;" onclick="window.avancarEtapaReporte(7)">PRÓXIMO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(5)">VOLTAR</button>
                    </div>
                </div>

                <div id="rep-step-7" style="display:none;">
                    <div style="background:#f8fafc; padding:12px; border-radius:12px; border:2px dashed #ef4444; margin-bottom:14px; text-align:center; user-select:none; -webkit-user-select:none;" oncontextmenu="return false;">
                        <span style="font-size: 11px; font-weight: 800; color: #ef4444; display: block; margin-bottom: 6px; text-transform: uppercase;">CÓDIGO DE SEGURANÇA</span>
                        <canvas id="canvas-captcha-rep" width="240" height="44" style="display:block; margin:0 auto; border-radius:6px; pointer-events:none;"></canvas>
                        <p style="font-size: 11px; color: #64748b; margin: 6px 0 0 0;">Digite o código exato acima (respeitando maiúsculas e minúsculas).</p>
                    </div>
                    <input type="text" id="rep-form-senha" placeholder="Digite o código de segurança..." autocomplete="off" onpaste="return false;" ondrop="return false;" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; margin-bottom: 10px; outline: none; font-weight:bold; text-align:center;">
                    <input type="text" id="rep-form-senha-conf" placeholder="Confirme o código de segurança..." autocomplete="off" onpaste="return false;" ondrop="return false;" style="width: 100%; padding: 12px; border-radius: 10px; border: 1px solid #cbd5e1; font-family: 'Plus Jakarta Sans', sans-serif; font-size: 13px; margin-bottom: 18px; outline: none; font-weight:bold; text-align:center;">
                    <div style="display:flex; flex-direction: column; gap:10px;">
                        <button class="btn-modal-aluno" style="background:#0f172a; margin-top:0;" onclick="window.enviarReporte()">ENVIAR CHAMADO TÉCNICO</button>
                        <button class="btn-modal-aluno" style="background:#f1f5f9; color:#64748b; margin-top:0;" onclick="window.voltarEtapaReporte(6)">VOLTAR</button>
                    </div>
                </div>
            </div>
        </div>

        <!-- ESTADO SEM CONCURSO -->

        <!-- ESTADO SEM CONCURSO -->
        <div id="estado-vazio-concurso" style="display:none; padding: 40px 20px; text-align:center;">
            <div style="font-size: 50px; color: #cbd5e1; margin-bottom: 20px;"><i class="fa-solid fa-folder-open"></i></div>
            <h2 style="color: #0f172a; font-weight: 900; margin-bottom: 10px;">Nenhum concurso vinculado</h2>
            <p style="color: #64748b; font-size: 14px; max-width: 300px; margin: 0 auto;">Seu perfil ainda não possui um concurso atribuído. Entre em contato com o suporte.</p>
        </div>

        <!-- VIEW 1: BOAS VINDAS -->
        <div id="view-boas-vindas" class="view-concurseiro" style="display: flex;">
            <div class="welcome-box">
                <div class="w-icon"><i class="fa-solid fa-graduation-cap"></i></div>
                <div class="w-title">Olá, ${primeiroNome}!</div>
                <div class="w-subtitle">Bons estudos hoje! Prepare-se para detonar nas questões.</div>
                
                <div id="box-carregando-inicial" style="display: flex; justify-content: center; margin: 20px 0;">
                    <i class="fa-solid fa-spinner fa-spin" style="font-size: 40px; color: #38bdf8;"></i>
                </div>

                <div id="cargo-atual-badge" style="display: none; align-items: center; justify-content: center; background: rgba(255,255,255,0.05); padding: 10px 15px; border-radius: 12px; margin-bottom: 25px; font-size: 14px; font-weight: 700; color: #38bdf8; border: 1px solid rgba(56,189,248,0.2); width: fit-content; margin-left: auto; margin-right: auto;"></div>
                
                <button id="btn-iniciar-jornada" class="btn-hc-primario" onclick="window.iniciarJornada()" style="display: none;">INICIAR</button>
            </div>
        </div>

        <!-- VIEW 2: MEU CONCURSO -->
        <div id="view-concurso" class="view-concurseiro">
            <button onclick="window.irParaView('view-boas-vindas')" style="background:none; border:none; color:#64748b; font-weight:700; margin-bottom:20px; cursor:pointer; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Voltar</button>
            
            <div class="card-concurso-select" onclick="window.verificarCargo()">
                <div class="cc-icon"><i class="fa-solid fa-building-columns"></i></div>
                <div class="cc-title" id="card-concurso-nome">Carregando...</div>
            </div>

            <div id="card-concurso-proximo" class="card-concurso-select" onclick="window.abrirOfertaSemestre()" style="display:none; margin-top:16px; border-color:#f59e0b; background:linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%); position:relative;">
                <span style="position:absolute; top:12px; right:12px; background:#ef4444; color:#fff; font-size:10px; font-weight:800; padding:4px 10px; border-radius:99px; text-transform:uppercase;">Promoção</span>
                <div class="cc-icon" style="color:#d97706;"><i class="fa-solid fa-lock"></i></div>
                <div class="cc-title" id="card-proximo-nome" style="color:#92400e;">Próximo Semestre</div>
                <div class="cc-subtitle" style="color:#b45309; margin-top:4px;">Toque para liberar com desconto</div>
            </div>
        </div>

        <!-- NOVA VIEW: CARGOS -->
        <div id="view-cargos" class="view-concurseiro">
            <button onclick="window.irParaView('view-concurso')" style="background:none; border:none; color:#64748b; font-weight:700; margin-bottom:20px; cursor:pointer; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Voltar</button>
            <h2 style="color: #0f172a; font-weight: 900; margin-bottom: 5px;">Selecione seu Cargo</h2>
            <p style="color: #ef4444; font-size: 13px; font-weight: bold; margin-bottom: 20px;">Atenção: A escolha do cargo é definitiva!</p>
            
            <div class="lista-disciplinas" id="lista-cargos"></div>
        </div>

        <!-- VIEW 3: DISCIPLINAS -->
        <div id="view-disciplinas" class="view-concurseiro">
            <button onclick="window.irParaView('view-concurso')" style="background:none; border:none; color:#64748b; font-weight:700; margin-bottom:20px; cursor:pointer; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Voltar</button>
            <h2 style="color: #0f172a; font-weight: 900; margin-bottom: 5px;">Disciplinas</h2>
            <p style="color: #64748b; font-size: 13px; margin-bottom: 20px;">Escolha a matéria que deseja praticar agora.</p>
            
            <div class="lista-disciplinas" id="lista-disciplinas"></div>
        </div>

        <!-- VIEW FEEDBACKS -->
        <div id="view-feedbacks" class="view-concurseiro">
            <button onclick="window.abrirDisciplinas()" style="background:none; border:none; color:#64748b; font-weight:700; margin-bottom:20px; cursor:pointer; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Voltar</button>
            <h2 style="color: #0f172a; font-weight: 900; margin-bottom: 5px;">Seus Feedbacks</h2>
            <p style="color: #64748b; font-size: 13px; margin-bottom: 20px;">Nossa equipe avaliou seus reportes.</p>
            <div id="lista-feedbacks-aluno"></div>
        </div>

        <!-- VIEW REVISAO (GRAFICOS E LISTAS) -->
        <div id="view-revisao" class="view-concurseiro">
            <button onclick="window.irParaView('view-questoes')" style="background:none; border:none; color:#64748b; font-weight:700; margin-bottom:20px; cursor:pointer; font-size:14px;"><i class="fa-solid fa-arrow-left"></i> Voltar para Questões</button>
            <h2 id="titulo-revisao" style="color: #0f172a; font-weight: 900; margin-bottom: 25px;">Revisão</h2>
            <div id="lista-revisao-conteudo"></div>
        </div>

        <!-- VIEW 4: RESOLUÇÃO -->
        <div id="view-questoes" class="view-concurseiro">
            <div id="loader-questoes" class="loader-q" style="display:none;">
                <i class="fa-solid fa-spinner fa-spin" style="font-size: 40px; color: #38bdf8;"></i>
            </div>

            <div id="fim-disciplina" style="display:none; flex-direction:column; align-items:center; text-align:center; padding: 40px 10px;">
                <div style="font-size: 60px; color: #10b981; margin-bottom: 20px;"><i class="fa-solid fa-check-double"></i></div>
                <h2 style="color: #0f172a; font-weight: 900; margin-bottom: 10px;">Parabéns!</h2>
                <p style="color: #64748b; font-size: 14px; margin-bottom: 30px;">Você já resolveu todas as questões desta disciplina.</p>
                <button class="btn-hc-primario" onclick="window.abrirDisciplinas()">ESCOLHER OUTRA DISCIPLINA</button>
            </div>

            <div id="area-resolucao" style="display:none;">
                <div class="q-header">
                    <button onclick="window.abrirDisciplinas()" style="background:none; border:none; color:#64748b; font-weight:700; cursor:pointer; font-size:14px; padding: 4px 6px 4px 0; flex-shrink: 0;"><i class="fa-solid fa-arrow-left"></i></button>
                    <div class="q-tag-concurso" id="q-concurso-nome">PF 2026</div>
                    <div style="flex:1; min-width: 2px;"></div>
                    <div id="display-timer" class="relogio-badge"><i class="fa-solid fa-clock"></i> <span id="texto-timer">00:00</span></div>
                    <div class="q-progresso-badge" id="q-progresso">1 / 100</div>
                </div>

                <div class="q-actions">
                    <button id="btn-timer" class="btn-acao-q" onclick="window.abrirMenuRelogio()" title="Tempo" style="color:#64748b;"><i class="fa-solid fa-clock"></i></button>
                    <button id="btn-fav-q" class="btn-acao-q" onclick="window.toggleFavorito()" title="Favoritar Questão" style="color:#64748b;"><i class="fa-solid fa-star"></i></button>
                    <button class="btn-acao-q" onclick="window.abrirModalReporte()" title="Reportar Erro" style="color:#64748b;"><i class="fa-solid fa-triangle-exclamation"></i></button>
                    <button class="btn-acao-q" onclick="window.abrirModalFiltroDisciplina()" title="Filtrar por Disciplina" style="color:#3b82f6;"><span style="font-weight:900; font-family:'Plus Jakarta Sans',sans-serif;">D</span></button>
                    <button class="btn-acao-q" onclick="window.abrirModalFiltroAssunto()" title="Filtrar por Assunto" style="color:#8b5cf6;"><span style="font-weight:900; font-family:'Plus Jakarta Sans',sans-serif;">A</span></button>
                    <button id="btn-mute-sound" class="btn-acao-q" onclick="window.toggleMute()" title="Mutar Som" style="color:#10b981;"><i class="fa-solid fa-volume-high"></i></button>
                </div>

                <div id="render-questao-aqui"></div>
                <div id="dica-swipe-mobile" class="dica-swipe-box">
                    <i class="fa-solid fa-arrow-left dica-swipe-seta"></i>
                    <span class="dica-swipe-texto">arraste para próxima questão</span>
                </div>

                <div class="placar-stats">
                    <button class="stat-btn" onclick="window.abrirModoRevisao('todas')">
                        <span class="stat-valor" id="stat-feitas">0</span>
                        <span class="stat-label">Resolvidas</span>
                    </button>
                    <button class="stat-btn" onclick="window.abrirModoRevisao('acertos')">
                        <span class="stat-valor" id="stat-acertos" style="color: #10b981;">0</span>
                        <span class="stat-label" style="color: #10b981;">Acertos</span>
                    </button>
                    <button class="stat-btn" onclick="window.abrirModoRevisao('erros')">
                        <span class="stat-valor" id="stat-erros" style="color: #ef4444;">0</span>
                        <span class="stat-label" style="color: #ef4444;">Erros</span>
                    </button>
                    <button class="stat-btn" onclick="window.abrirModoRevisao('grafico')">
                        <span class="stat-valor" id="stat-pct" style="color: #3b82f6;">0%</span>
                        <span class="stat-label" style="color: #3b82f6;">Gráficos</span>
                    </button>
                </div>

                <button class="btn-proxima-desk" onclick="window.avancarPosResposta()">PRÓXIMA QUESTÃO <i class="fa-solid fa-arrow-right"></i></button>
                <span class="instrucao-swipe">Arraste o card da questão para a esquerda para avançar</span>
            </div>
        </div>

    </div>
    `;
});
