# Nuvio TV: minha configuração

Configuração do [Nuvio TV](https://github.com/NuvioMedia/NuvioTVSmart) com addons de conteúdo **dublado em PT-BR** e **descrições em português**, mais um script que instala tudo numa TV Samsung.

## O que está configurado

A lista completa fica em [`config/nuvio-config.json`](config/nuvio-config.json). A ordem é a prioridade na tela de fontes.

| # | Addon | Para quê |
|---|---|---|
| 1 | Nuvio Catalog Addon (pt-BR, região BR) | Tela inicial com títulos e sinopses em português |
| 2 | FenixFlix | Dublado PT-BR, links diretos até 4K, rápido |
| 3 | Iracemaflix | Dublado e legendado, canais de TV, novelas e doramas (mais lento, ~15 s) |
| 4 | Torrentio (fontes BR: Comando, BluDV, Mico-Leão Dublado; português primeiro) | Torrents dublados |
| 5 | OpenSubtitles v3 | Legendas |
| 6 | Adult Stremio Addon | Opcional, só com `--include-optional` |

Também liga o **TMDB em `pt-br`**, que traduz as descrições que vêm dos outros addons.

Removidos de propósito: Brazuca Torrents (respondia erro em tudo) e o Cinemeta padrão (inglês).

## Jeito mais fácil: mesma conta Nuvio

Os addons e o idioma estão salvos na minha conta Nuvio. Em outra TV com o Nuvio instalado, é só entrar na mesma conta (Configurações → Conta → QR code) que tudo sincroniza sozinho.

## Outra TV Samsung com outra conta, ou sem conta

Precisa de um PC com [Node.js 22+](https://nodejs.org) na mesma rede da TV.

1. Na TV: **Apps**, digite `12345` no controle, ligue o **Developer Mode** e coloque o IP deste PC em **Host PC IP**. Reinicie a TV.
2. Descubra o IP da TV: Configurações → Geral → Rede → Status da rede → Configurações de IP.
3. No PC:

   ```bash
   git clone https://github.com/bittenks/nuvio-tv-config.git
   cd nuvio-tv-config
   npm install
   node scripts/setup-samsung.mjs --ip 192.168.0.50
   ```

O script:

1. instala ou atualiza o Nuvio com o instalador oficial (na primeira vez numa TV nova ele mostra um link de login da Samsung para criar o certificado; abra no navegador deste PC);
2. abre o Nuvio em modo debug e aplica os addons e o idioma **por dentro do app**;
3. com conta Nuvio conectada, salva na conta; sem conta, salva só na TV;
4. mantém addons extras que a TV já tinha (use `--replace` para deixar só os da lista).

**Deixe a TV ligada com o Nuvio na tela** enquanto o script roda. Com a TV em standby o app fica pausado e o script para sem alterar nada.

Opções:

| Opção | Efeito |
|---|---|
| `--skip-install` | Não instala/atualiza, só aplica a configuração |
| `--include-optional` | Inclui os addons marcados como opcionais |
| `--replace` | Remove os addons que não estão na lista |

## TV LG (webOS) ou instalação manual

O script de configuração é só para Samsung. Para LG, instale o Nuvio com o [instalador oficial](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) e:

- entre na mesma conta Nuvio, **ou**
- adicione os addons à mão: no app, Addons → QR code → abra no celular e cole cada `url` de `config/nuvio-config.json`. Depois ative **TMDB** com idioma **Português (Brasil)** nas configurações.

## Torrentio bloqueado pela operadora

Algumas operadoras bloqueiam `torrentio.strem.fun` no DNS. Na TV: Configurações → Geral → Rede → Status da rede → Configurações de IP → DNS manual `1.1.1.1` (ou `8.8.8.8`).

## Testar se os addons ainda funcionam

Addons da comunidade saem do ar com frequência. Para conferir:

```bash
npm run test:addons              # usa o DNS deste PC
npm run test:addons -- --public-dns   # simula a TV com DNS 1.1.1.1
```

Se algum parar, troque a `url` em `config/nuvio-config.json` e rode o script de novo.

## Segurança

Este repositório não guarda tokens, senhas nem certificados. O certificado Samsung de cada TV fica no PC, em `%APPDATA%\Nuvio TV Installer\samsung-certificates`. **Faça backup dessa pasta**: sem o certificado original não dá para atualizar o Nuvio naquela TV sem reinstalar.
