#!/bin/sh
# ============================================================
# Vocero CRM — entrypoint del contenedor
#
# Adjuntos, logo e icono se guardan en MEDIA_DIR (/data/media en la imagen) y
# la app corre como `vocero`. Las plataformas montan el volumen de /data con
# el dueño que quieren —Coolify y Railway, como root—, y entonces todo
# guardado fallaba con EACCES.
#
# - Arrancando como root (el default): crea MEDIA_DIR, le da a `vocero` SOLO
#   lo que todavía no es suyo —un volumen grande no se re-chownea entero en
#   cada arranque— y baja a `vocero` con su-exec antes de correr la app.
# - Arrancando sin root (`--user`, o una plataforma que fuerza el uid): no se
#   pueden cambiar dueños. Se arranca igual y, si MEDIA_DIR no es escribible,
#   se avisa qué hacer. Esto nunca tumba el contenedor: el resto del CRM
#   funciona sin adjuntos.
#
# Va DELANTE del entrypoint de la imagen de node (docker-entrypoint.sh, que
# antepone `node` si el primer argumento no es un comando) y le pasa la posta:
# no lo reemplaza.
# ============================================================
set -u

APP_USER=vocero

# Vacía cuenta como ausente, igual que en la app (src/lib/env.ts): un panel que
# inyecta MEDIA_DIR="" no debe mandar los archivos fuera del volumen.
: "${MEDIA_DIR:=/data/media}"
export MEDIA_DIR

warn() {
  echo "[entrypoint] AVISO: $*" >&2
}

# Da a APP_USER lo que no es suyo bajo $1. `chown -h` cambia el enlace y nunca
# su destino: un symlink dentro del volumen no sirve para adueñarse de nada
# fuera de él.
fix_owner() {
  [ -e "$1" ] || return 0
  find "$1" ! -user "$APP_USER" -exec chown -h "$APP_USER:$APP_USER" {} + ||
    warn "no se pudo dar $1 a $APP_USER; revisa los permisos del volumen"
}

if [ "$(id -u)" = "0" ]; then
  if [ -n "${META_APP_SECRET_FILE:-}" ]; then
    if [ -n "${META_APP_SECRET:-}" ] || [ ! -f "$META_APP_SECRET_FILE" ] || [ -L "$META_APP_SECRET_FILE" ]; then
      warn "META_APP_SECRET_FILE inválido ou combinado com META_APP_SECRET; inicialização cancelada"
      exit 1
    fi
    META_SECRET_SOURCE_MODE=$(stat -c '%a' "$META_APP_SECRET_FILE" 2>/dev/null || true)
    if [ "$META_SECRET_SOURCE_MODE" != "400" ] && [ "$META_SECRET_SOURCE_MODE" != "600" ]; then
      warn "META_APP_SECRET_FILE deve ter permissão 0400 ou 0600; inicialização cancelada"
      exit 1
    fi
    META_SECRET_SOURCE_SIZE=$(stat -c '%s' "$META_APP_SECRET_FILE" 2>/dev/null || true)
    case "$META_SECRET_SOURCE_SIZE" in
      ''|*[!0-9]*)
        warn "não foi possível validar META_APP_SECRET_FILE; inicialização cancelada"
        exit 1
        ;;
    esac
    if [ "$META_SECRET_SOURCE_SIZE" -lt 1 ] || [ "$META_SECRET_SOURCE_SIZE" -gt 4096 ]; then
      warn "META_APP_SECRET_FILE deve ter de 1 a 4096 bytes; inicialização cancelada"
      exit 1
    fi
    if ! install -m 0400 -o "$APP_USER" -g "$APP_USER" \
      "$META_APP_SECRET_FILE" /dev/shm/vocero-meta-app-secret; then
      warn "não foi possível projetar META_APP_SECRET_FILE em tmpfs; inicialização cancelada"
      exit 1
    fi
    META_APP_SECRET_FILE=/dev/shm/vocero-meta-app-secret
    export META_APP_SECRET_FILE
    META_SECRET_PRELOAD=--require=/usr/local/lib/vocero-meta-secret-bootstrap.cjs
    if [ -n "${NODE_OPTIONS:-}" ]; then
      NODE_OPTIONS="$NODE_OPTIONS $META_SECRET_PRELOAD"
    else
      NODE_OPTIONS=$META_SECRET_PRELOAD
    fi
    export NODE_OPTIONS
  fi
  mkdir -p "$MEDIA_DIR" || warn "no se pudo crear MEDIA_DIR=$MEDIA_DIR"
  fix_owner /data
  case "$MEDIA_DIR" in
    /data | /data/*) ;; # ya cubierto por /data
    /*)
      # Absoluto fuera de /data: solo un directorio propio de al menos dos
      # niveles (p. ej. /srv/media). Jamás la raíz ni un directorio de primer
      # nivel: un MEDIA_DIR mal escrito no puede adueñarse del sistema.
      case "${MEDIA_DIR#/}" in
        */?*) fix_owner "$MEDIA_DIR" ;;
        *) warn "MEDIA_DIR=$MEDIA_DIR es demasiado general: no se le cambia el dueño; usa /data/media" ;;
      esac
      ;;
    # Relativo a /app: p. ej. el ./.dev-media que traía el .env.example viejo
    # y alguien copió a su panel. Funciona, pero no persiste entre deploys.
    *) fix_owner "$MEDIA_DIR" ;;
  esac
  exec su-exec "$APP_USER" docker-entrypoint.sh "$@"
fi

if [ -n "${META_APP_SECRET_FILE:-}" ]; then
  warn "META_APP_SECRET_FILE requer o entrypoint root para projetar o segredo em tmpfs"
  exit 1
fi

if ! { mkdir -p "$MEDIA_DIR" 2>/dev/null && [ -w "$MEDIA_DIR" ]; }; then
  warn "MEDIA_DIR=$MEDIA_DIR no es escribible por el uid $(id -u): adjuntos, logo e icono no se podrán guardar."
  warn "Monta en /data un volumen que ese uid pueda escribir, o arranca el contenedor sin --user (como root, el default) para que este script le dé el volumen a $APP_USER."
fi
exec docker-entrypoint.sh "$@"
