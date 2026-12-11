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
      set
