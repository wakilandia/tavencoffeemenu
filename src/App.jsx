import React, { useEffect, useRef, useState } from 'react';
import { supabase } from './supabaseClient';

const BUCKET = 'pixvault-images';
const DEFAULT_ALBUM_TITLE = 'Taven Coffee Menu';
const ADMIN_USER = 'taven.admin';
const ADMIN_PASS = 'taven123coffee';
const AUTH_STORAGE_KEY = 'taven_admin_auth';
const MIN_SCALE = 1;
const MAX_SCALE = 4;

function getTouchDistance(touches) {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

function clampPan(x, y, scale, stageEl) {
  if (scale <= 1 || !stageEl) return { x: 0, y: 0 };
  const rect = stageEl.getBoundingClientRect();
  const maxOffsetX = ((scale - 1) * rect.width) / 2 + 40;
  const maxOffsetY = ((scale - 1) * rect.height) / 2 + 40;
  return {
    x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
    y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
  };
}

export default function App() {
  const [album, setAlbum] = useState(null);
  const [images, setImages] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isShareView, setIsShareView] = useState(false);

  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    try {
      return localStorage.getItem(AUTH_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [showLandingLogin, setShowLandingLogin] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const isShared = params.get('view') === 'share';
      const authed = localStorage.getItem(AUTH_STORAGE_KEY) === 'true';
      return !isShared && !authed;
    } catch {
      return true;
    }
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [isEditMode, setIsEditMode] = useState(() => {
    try {
      return localStorage.getItem(AUTH_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isPinching, setIsPinching] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const fileInputRef = useRef(null);
  const stageRef = useRef(null);
  const lastTapTime = useRef(0);
  const gestureRef = useRef({
    mode: null,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    initialDist: 0,
    initialScale: 1,
  });

  const isZoomed = scale > 1.01;

  function resetZoom() {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }

  function setZoomLevel(nextScale) {
    const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(nextScale.toFixed(2))));
    if (clamped <= 1) {
      resetZoom();
      return;
    }
    setScale(clamped);
    setPan((prev) => clampPan(prev.x, prev.y, clamped, stageRef.current));
  }

  useEffect(() => {
    document.title = DEFAULT_ALBUM_TITLE;
    const params = new URLSearchParams(window.location.search);
    const shareFlag = params.get('view') === 'share';
    setIsShareView(shareFlag);

    if (shareFlag) {
      setShowLandingLogin(false);
      setIsEditMode(false);
    }

    loadAlbumAndImages(params.get('album'));
  }, []);

  useEffect(() => {
    function onFullscreenChange() {
      const active = Boolean(
        document.fullscreenElement || document.webkitFullscreenElement
      );
      setIsFullscreen(active);
      resetZoom();
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  function handleLoginSubmit(e) {
    e.preventDefault();
    if (username.trim() === ADMIN_USER && password === ADMIN_PASS) {
      setLoginError('');
      setIsAuthenticated(true);
      setIsEditMode(true);
      setShowLandingLogin(false);
      setPassword('');
      setShowPassword(false);
      try {
        localStorage.setItem(AUTH_STORAGE_KEY, 'true');
      } catch {
        // ignore storage errors
      }
      showToast('Signed in');
    } else {
      setLoginError('Invalid username or password.');
    }
  }

  function handleLogout() {
    setIsAuthenticated(false);
    setIsEditMode(false);
    setShowLandingLogin(true);
    setShowPassword(false);
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }

  async function loadAlbumAndImages(requestedId) {
    setLoading(true);
    setError('');
    try {
      let currentAlbum = null;

      if (requestedId) {
        const { data: byId } = await supabase
          .from('albums')
          .select('*')
          .eq('id', requestedId)
          .maybeSingle();
        currentAlbum = byId;
      }

      if (!currentAlbum) {
        const { data: firstAlbum, error: listErr } = await supabase
          .from('albums')
          .select('*')
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (listErr) throw listErr;
        currentAlbum = firstAlbum;
      }

      if (!currentAlbum) {
        const { data: created, error: createErr } = await supabase
          .from('albums')
          .insert([{ title: DEFAULT_ALBUM_TITLE }])
          .select()
          .single();
        if (createErr) throw createErr;
        currentAlbum = created;
      }

      setAlbum(currentAlbum);

      const { data: rows, error: imgErr } = await supabase
        .from('album_images')
        .select('*')
        .eq('album_id', currentAlbum.id)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });

      if (imgErr) throw imgErr;
      setImages(rows || []);
      setActiveIndex(0);
      resetZoom();
    } catch (err) {
      setError(`Failed to load menu: ${err.message || err}`);
    } finally {
      setLoading(false);
    }
  }

  function showToast(msg) {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? '' : prev));
    }, 2500);
  }

  async function handleFilesSelected(fileList) {
    if (!fileList || fileList.length === 0 || !album) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;

    setUploading(true);
    setError('');

    try {
      const baseOrder = images.length;
      const insertedRows = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
        const safeBase = file.name
          .replace(/\.[^/.]+$/, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 32);
        const path = `menu/${Date.now()}_${i}_${safeBase}.${ext}`;

        const { error: uploadErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, file, { cacheControl: '3600', upsert: false });

        if (uploadErr) throw uploadErr;

        const { data: pubData } = supabase.storage.from(BUCKET).getPublicUrl(path);
        const publicUrl = pubData?.publicUrl;

        const { data: inserted, error: dbErr } = await supabase
          .from('album_images')
          .insert([
            {
              album_id: album.id,
              title: safeBase,
              caption: '',
              storage_path: path,
              image_url: publicUrl,
              public_url: publicUrl,
              sort_order: baseOrder + i,
            },
          ])
          .select()
          .single();

        if (dbErr) throw dbErr;
        insertedRows.push(inserted);
      }

      const nextList = [...images, ...insertedRows];
      setImages(nextList);
      setActiveIndex(nextList.length - insertedRows.length);
      resetZoom();
      showToast(`Uploaded ${insertedRows.length} image${insertedRows.length > 1 ? 's' : ''}`);
    } catch (err) {
      setError(`Upload failed: ${err.message || err}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDeleteCurrent() {
    const current = images[activeIndex];
    if (!current) return;
    setError('');
    try {
      if (current.storage_path) {
        await supabase.storage.from(BUCKET).remove([current.storage_path]);
      }
      const { error: delErr } = await supabase
        .from('album_images')
        .delete()
        .eq('id', current.id);
      if (delErr) throw delErr;

      const updated = images.filter((_, idx) => idx !== activeIndex);
      setImages(updated);
      setActiveIndex((prev) => Math.max(0, Math.min(prev, updated.length - 1)));
      resetZoom();
      showToast('Removed image');
    } catch (err) {
      setError(`Delete failed: ${err.message || err}`);
    }
  }

  function goTo(idx) {
    if (!images.length) return;
    const wrapped = (idx + images.length) % images.length;
    setActiveIndex(wrapped);
    resetZoom();
  }

  function handleTouchStart(e) {
    if (e.touches.length === 2) {
      gestureRef.current = {
        mode: 'pinch',
        startX: 0,
        startY: 0,
        startPanX: pan.x,
        startPanY: pan.y,
        initialDist: getTouchDistance(e.touches),
        initialScale: scale,
      };
      setIsPinching(true);
      setIsDragging(false);
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      if (scale > 1.01) {
        gestureRef.current = {
          mode: 'pan',
          startX: t.clientX,
          startY: t.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
          initialDist: 0,
          initialScale: scale,
        };
        setIsDragging(true);
      } else {
        gestureRef.current = {
          mode: 'swipe',
          startX: t.clientX,
          startY: t.clientY,
          startPanX: 0,
          startPanY: 0,
          initialDist: 0,
          initialScale: 1,
        };
      }
    }
  }

  function handleTouchMove(e) {
    if (e.touches.length === 2 && gestureRef.current.mode === 'pinch') {
      const dist = getTouchDistance(e.touches);
      if (gestureRef.current.initialDist > 0) {
        const ratio = dist / gestureRef.current.initialDist;
        const nextScale = Math.max(
          MIN_SCALE,
          Math.min(MAX_SCALE, gestureRef.current.initialScale * ratio)
        );
        if (nextScale <= 1.02) {
          resetZoom();
        } else {
          setScale(nextScale);
          setPan((prev) => clampPan(prev.x, prev.y, nextScale, stageRef.current));
        }
      }
      return;
    }

    if (e.touches.length === 1 && gestureRef.current.mode === 'pan' && scale > 1.01) {
      const t = e.touches[0];
      const nextX = gestureRef.current.startPanX + (t.clientX - gestureRef.current.startX);
      const nextY = gestureRef.current.startPanY + (t.clientY - gestureRef.current.startY);
      setPan(clampPan(nextX, nextY, scale, stageRef.current));
    }
  }

  function handleTouchEnd(e) {
    if (e.touches.length < 2) {
      setIsPinching(false);
    }

    if (gestureRef.current.mode === 'swipe' && e.changedTouches.length === 1) {
      const deltaX = e.changedTouches[0].clientX - gestureRef.current.startX;
      if (Math.abs(deltaX) > 45) {
        if (deltaX < 0) goTo(activeIndex + 1);
        else goTo(activeIndex - 1);
      }
    }

    if (e.touches.length === 0) {
      gestureRef.current.mode = null;
      setIsDragging(false);
    } else if (e.touches.length === 1 && scale > 1.01) {
      const t = e.touches[0];
      gestureRef.current = {
        mode: 'pan',
        startX: t.clientX,
        startY: t.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        initialDist: 0,
        initialScale: scale,
      };
      setIsDragging(true);
    }
  }

  function handleMouseDown(e) {
    if (scale <= 1.01 || e.button !== 0) return;
    gestureRef.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      initialDist: 0,
      initialScale: scale,
    };
    setIsDragging(true);
  }

  function handleMouseMove(e) {
    if (!isDragging || gestureRef.current.mode !== 'pan' || scale <= 1.01) return;
    const nextX = gestureRef.current.startPanX + (e.clientX - gestureRef.current.startX);
    const nextY = gestureRef.current.startPanY + (e.clientY - gestureRef.current.startY);
    setPan(clampPan(nextX, nextY, scale, stageRef.current));
  }

  function handleMouseUp() {
    if (isDragging) {
      setIsDragging(false);
      gestureRef.current.mode = null;
    }
  }

  function handleStageTap() {
    const now = Date.now();
    if (now - lastTapTime.current < 280) {
      if (scale > 1.01) resetZoom();
      else setZoomLevel(2);
    }
    lastTapTime.current = now;
  }

  async function toggleFullscreen(e) {
    if (e) e.stopPropagation();
    const el = stageRef.current;

    try {
      const currentlyFs = Boolean(
        document.fullscreenElement || document.webkitFullscreenElement
      );

      if (!isFullscreen) {
        resetZoom();
        if (el?.requestFullscreen) {
          await el.requestFullscreen();
          setIsFullscreen(true);
        } else if (el?.webkitRequestFullscreen) {
          el.webkitRequestFullscreen();
          setIsFullscreen(true);
        } else {
          setIsFullscreen(true);
        }
      } else {
        if (currentlyFs && document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (currentlyFs && document.webkitExitFullscreen) {
          document.webkitExitFullscreen();
        }
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((prev) => !prev);
    }
  }

  async function handleShare() {
    const url = new URL(window.location.href);
    if (album?.id) url.searchParams.set('album', album.id);
    url.searchParams.set('view', 'share');
    const shareUrl = url.toString();

    try {
      if (navigator.share) {
        await navigator.share({ title: DEFAULT_ALBUM_TITLE, url: shareUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Share link copied');
      }
    } catch {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Share link copied');
      }
    }
  }

  const currentImage = images[activeIndex] || null;
  const canEdit = isAuthenticated && isEditMode && !isShareView;

  if (showLandingLogin && !isShareView) {
    return (
      <div style={styles.loginPage}>
        <form onSubmit={handleLoginSubmit} style={styles.loginCard}>
          <div style={styles.loginBadge}>TAVEN COFFEE</div>
          <h1 style={styles.loginTitle}>{DEFAULT_ALBUM_TITLE}</h1>
          <p style={styles.loginSubtitle}>Sign in to manage menu pages</p>

          {loginError && <div style={styles.loginError}>{loginError}</div>}

          <label style={styles.inputLabel}>
            Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter username"
              autoComplete="username"
              style={styles.inputField}
              required
            />
          </label>

          <label style={styles.inputLabel}>
            Password
            <div style={styles.passwordWrap}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                style={styles.passwordInput}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                style={styles.eyeBtn}
              >
                {showPassword ? (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                ) : (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </label>

          <button type="submit" style={styles.loginSubmitBtn}>
            Sign In
          </button>

          <button
            type="button"
            onClick={() => setShowLandingLogin(false)}
            style={styles.guestBtn}
          >
            View Menu as Guest
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div style={styles.brandTitle}>{DEFAULT_ALBUM_TITLE}</div>

        <div style={styles.headerActions}>
          {!isShareView && isAuthenticated && (
            <>
              <button
                type="button"
                onClick={() => setIsEditMode((v) => !v)}
                style={{
                  ...styles.pillBtn,
                  ...(isEditMode ? styles.pillBtnActive : {}),
                }}
              >
                {isEditMode ? 'Done' : 'Edit'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                style={styles.pillBtn}
              >
                Logout
              </button>
            </>
          )}
          {!isShareView && !isAuthenticated && (
            <button
              type="button"
              onClick={() => setShowLandingLogin(true)}
              style={styles.pillBtn}
            >
              Admin Login
            </button>
          )}
          <button type="button" onClick={handleShare} style={styles.shareBtn}>
            Share
          </button>
        </div>
      </header>

      {error && (
        <div style={styles.errorBanner}>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} style={styles.bannerClose}>
            ✕
          </button>
        </div>
      )}

      {notice && <div style={styles.noticeBanner}>{notice}</div>}

      <main style={styles.main}>
        {loading ? (
          <div style={styles.emptyBox}>Loading menu...</div>
        ) : images.length === 0 ? (
          <div style={styles.emptyBox}>
            <p style={styles.emptyTitle}>No menu pages uploaded yet</p>
            {canEdit && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                style={styles.chooseBtn}
              >
                {uploading ? 'Uploading...' : 'Choose Images'}
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              ref={stageRef}
              style={{
                ...(isFullscreen ? styles.stageFullscreen : styles.stage),
                touchAction: isZoomed ? 'none' : 'pan-y',
              }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onClick={handleStageTap}
            >
              <img
                src={currentImage.image_url || currentImage.public_url}
                alt={currentImage.title || `Menu page ${activeIndex + 1}`}
                style={{
                  ...styles.stageImg,
                  height: isFullscreen ? '100%' : '72dvh',
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                  transition:
                    isDragging || isPinching
                      ? 'none'
                      : 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)',
                  cursor: isZoomed ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
                }}
                draggable={false}
              />

              <div style={styles.counterBadge}>
                {activeIndex + 1} / {images.length}
                {isZoomed ? ` · ${scale.toFixed(1)}x` : ''}
              </div>

              <button
                type="button"
                aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
                onClick={toggleFullscreen}
                style={styles.fullscreenBtn}
              >
                {isFullscreen ? '✕' : '⛶'}
              </button>

              <div
                style={styles.zoomGroup}
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoomLevel(scale - 0.5)}
                  disabled={scale <= MIN_SCALE}
                  style={styles.zoomStepBtn}
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoomLevel(scale + 0.5)}
                  disabled={scale >= MAX_SCALE}
                  style={styles.zoomStepBtn}
                >
                  +
                </button>
              </div>

              {images.length > 1 && !isZoomed && (
                <>
                  <button
                    type="button"
                    aria-label="Previous image"
                    onClick={(e) => {
                      e.stopPropagation();
                      goTo(activeIndex - 1);
                    }}
                    style={{ ...styles.arrowBtn, left: 10 }}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    aria-label="Next image"
                    onClick={(e) => {
                      e.stopPropagation();
                      goTo(activeIndex + 1);
                    }}
                    style={{ ...styles.arrowBtn, right: 10 }}
                  >
                    ›
                  </button>
                </>
              )}
            </div>

            <div style={styles.controlsWrap}>
              <div style={styles.navRow}>
                <button
                  type="button"
                  onClick={() => goTo(activeIndex - 1)}
                  disabled={images.length <= 1}
                  style={styles.navBtn}
                >
                  ‹ Prev
                </button>

                <span style={styles.modeTag}>
                  {isZoomed
                    ? 'Drag to pan · Pinch or − to reset'
                    : canEdit
                    ? 'Editing'
                    : 'View Only'}
                </span>

                <button
                  type="button"
                  onClick={() => goTo(activeIndex + 1)}
                  disabled={images.length <= 1}
                  style={styles.navBtn}
                >
                  Next ›
                </button>
              </div>

              {images.length > 1 && (
                <div style={styles.thumbStrip}>
                  {images.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => goTo(idx)}
                      style={{
                        ...styles.thumbBtn,
                        borderColor: idx === activeIndex ? '#38bdf8' : 'transparent',
                      }}
                    >
                      <img
                        src={item.image_url || item.public_url}
                        alt={`Page ${idx + 1}`}
                        style={styles.thumbImg}
                      />
                    </button>
                  ))}
                </div>
              )}

              {canEdit && (
                <div style={styles.editBar}>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    style={styles.primaryBtn}
                  >
                    {uploading ? 'Uploading...' : '+ Add Images'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteCurrent}
                    style={styles.dangerBtn}
                  >
                    Delete Current
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => handleFilesSelected(e.target.files)}
        style={{ display: 'none' }}
      />
    </div>
  );
}

const styles = {
  loginPage: {
    minHeight: '100dvh',
    backgroundColor: '#0b0f17',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
  },
  loginCard: {
    width: '100%',
    maxWidth: '380px',
    backgroundColor: '#111827',
    border: '1px solid rgba(148, 163, 184, 0.2)',
    borderRadius: '16px',
    padding: '24px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  loginBadge: {
    alignSelf: 'flex-start',
    padding: '4px 10px',
    borderRadius: '999px',
    backgroundColor: 'rgba(14, 165, 233, 0.16)',
    border: '1px solid rgba(56, 189, 248, 0.35)',
    color: '#7dd3fc',
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.06em',
  },
  loginTitle: {
    margin: 0,
    fontSize: '22px',
    fontWeight: 700,
    color: '#f8fafc',
  },
  loginSubtitle: {
    margin: '-6px 0 2px',
    fontSize: '13px',
    color: '#94a3b8',
  },
  loginError: {
    padding: '10px 12px',
    borderRadius: '10px',
    backgroundColor: 'rgba(127, 29, 29, 0.55)',
    border: '1px solid rgba(248, 113, 113, 0.45)',
    color: '#fecaca',
    fontSize: '13px',
  },
  inputLabel: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    fontSize: '13px',
    fontWeight: 600,
    color: '#e2e8f0',
  },
  inputField: {
    padding: '11px 12px',
    borderRadius: '10px',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    backgroundColor: '#0b0f17',
    color: '#f8fafc',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box',
  },
  passwordWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    width: '100%',
  },
  passwordInput: {
    width: '100%',
    padding: '11px 42px 11px 12px',
    borderRadius: '10px',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    backgroundColor: '#0b0f17',
    color: '#f8fafc',
    fontSize: '14px',
    outline: 'none',
    boxSizing: 'border-box',
  },
  eyeBtn: {
    position: 'absolute',
    right: '8px',
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    color: '#94a3b8',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '4px',
    cursor: 'pointer',
  },
  loginSubmitBtn: {
    marginTop: '4px',
    padding: '11px 14px',
    borderRadius: '10px',
    border: 'none',
    backgroundColor: '#0284c7',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  guestBtn: {
    padding: '10px 14px',
    borderRadius: '10px',
    border: '1px solid rgba(148, 163, 184, 0.24)',
    backgroundColor: 'transparent',
    color: '#cbd5e1',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  page: {
    minHeight: '100dvh',
    backgroundColor: '#0b0f17',
    color: '#f8fafc',
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    position: 'sticky',
    top: 0,
    zIndex: 20,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    backgroundColor: 'rgba(11, 15, 23, 0.92)',
    backdropFilter: 'blur(10px)',
    borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
  },
  brandTitle: {
    fontSize: '16px',
    fontWeight: 700,
    letterSpacing: '0.01em',
    color: '#f8fafc',
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  pillBtn: {
    padding: '6px 12px',
    borderRadius: '999px',
    border: '1px solid rgba(148, 163, 184, 0.28)',
    backgroundColor: '#141c2b',
    color: '#e2e8f0',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  pillBtnActive: {
    borderColor: '#38bdf8',
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    color: '#7dd3fc',
  },
  shareBtn: {
    padding: '6px 14px',
    borderRadius: '999px',
    border: 'none',
    backgroundColor: '#0ea5e9',
    color: '#ffffff',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  errorBanner: {
    margin: '8px 12px 0',
    padding: '10px 12px',
    borderRadius: '10px',
    backgroundColor: 'rgba(127, 29, 29, 0.55)',
    border: '1px solid rgba(248, 113, 113, 0.45)',
    color: '#fecaca',
    fontSize: '13px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '8px',
  },
  bannerClose: {
    background: 'none',
    border: 'none',
    color: '#fecaca',
    fontSize: '15px',
    cursor: 'pointer',
  },
  noticeBanner: {
    margin: '8px 12px 0',
    padding: '8px 12px',
    borderRadius: '10px',
    backgroundColor: 'rgba(14, 165, 233, 0.18)',
    border: '1px solid rgba(56, 189, 248, 0.35)',
    color: '#bae6fd',
    fontSize: '13px',
    textAlign: 'center',
  },
  main: {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    maxWidth: '900px',
    margin: '0 auto',
  },
  stage: {
    position: 'relative',
    width: '100%',
    minHeight: '72dvh',
    backgroundColor: '#05070c',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    userSelect: 'none',
  },
  stageFullscreen: {
    position: 'fixed',
    inset: 0,
    zIndex: 50,
    width: '100vw',
    height: '100dvh',
    backgroundColor: '#05070c',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    userSelect: 'none',
  },
  stageImg: {
    width: '100%',
    height: '72dvh',
    objectFit: 'contain',
    display: 'block',
    transformOrigin: 'center center',
    willChange: 'transform',
  },
  counterBadge: {
    position: 'absolute',
    top: '12px',
    left: '12px',
    padding: '4px 10px',
    borderRadius: '8px',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    color: '#f8fafc',
    fontSize: '12px',
    fontWeight: 600,
    zIndex: 5,
  },
  fullscreenBtn: {
    position: 'absolute',
    top: '12px',
    right: '86px',
    width: '32px',
    height: '32px',
    borderRadius: '8px',
    border: '1px solid rgba(148, 163, 184, 0.3)',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    color: '#f8fafc',
    fontSize: '15px',
    lineHeight: 1,
    cursor: 'pointer',
    zIndex: 5,
  },
  zoomGroup: {
    position: 'absolute',
    top: '12px',
    right: '12px',
    display: 'flex',
    gap: '4px',
    zIndex: 5,
  },
  zoomStepBtn: {
    width: '32px',
    height: '32px',
    borderRadius: '8px',
    border: '1px solid rgba(148, 163, 184, 0.3)',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    color: '#f8fafc',
    fontSize: '17px',
    lineHeight: 1,
    cursor: 'pointer',
  },
  arrowBtn: {
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    width: '38px',
    height: '38px',
    borderRadius: '999px',
    border: '1px solid rgba(148, 163, 184, 0.25)',
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    color: '#f8fafc',
    fontSize: '22px',
    lineHeight: 1,
    cursor: 'pointer',
    zIndex: 5,
  },
  controlsWrap: {
    padding: '10px 12px 18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  navRow: {
    display: 'grid',
    gridTemplateColumns: '1fr auto 1fr',
    alignItems: 'center',
    gap: '8px',
  },
  navBtn: {
    padding: '10px 12px',
    borderRadius: '10px',
    border: '1px solid rgba(148, 163, 184, 0.22)',
    backgroundColor: '#111827',
    color: '#f1f5f9',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  modeTag: {
    fontSize: '12px',
    color: '#94a3b8',
    padding: '0 8px',
    textAlign: 'center',
  },
  thumbStrip: {
    display: 'flex',
    gap: '8px',
    overflowX: 'auto',
    paddingBottom: '4px',
  },
  thumbBtn: {
    padding: 0,
    borderRadius: '8px',
    border: '2px solid transparent',
    overflow: 'hidden',
    flexShrink: 0,
    width: '62px',
    height: '62px',
    backgroundColor: '#111827',
    cursor: 'pointer',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  editBar: {
    display: 'flex',
    gap: '8px',
    marginTop: '2px',
  },
  chooseBtn: {
    padding: '11px 20px',
    borderRadius: '10px',
    border: 'none',
    backgroundColor: '#0284c7',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
    alignSelf: 'center',
  },
  primaryBtn: {
    flex: 1,
    padding: '10px 14px',
    borderRadius: '10px',
    border: 'none',
    backgroundColor: '#0284c7',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  dangerBtn: {
    padding: '10px 14px',
    borderRadius: '10px',
    border: '1px solid rgba(248, 113, 113, 0.35)',
    backgroundColor: 'rgba(127, 29, 29, 0.35)',
    color: '#fca5a5',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  emptyBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '48px 16px',
    gap: '14px',
    color: '#94a3b8',
  },
  emptyTitle: {
    margin: 0,
    fontSize: '15px',
  },
};
