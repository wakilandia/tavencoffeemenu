import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Upload,
  Plus,
  Trash2,
  Share2,
  Check,
  Edit3,
  Eye,
  FolderOpen,
  X,
  ArrowLeft,
  ArrowRight,
  ZoomIn,
  ZoomOut,
  Image as ImageIcon,
} from 'lucide-react';
import { supabase } from './supabaseClient';

const BUCKET_NAME = 'pixvault-images';

async function compressImage(file, maxWidth = 1920, quality = 0.85) {
  if (!file.type.startsWith('image/')) return file;

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);

        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        canvas.toBlob(
          (blob) => {
            if (!blob) return resolve(file);
            const cleanName = file.name.replace(/\.[^/.]+$/, '') + '.jpg';
            resolve(new File([blob], cleanName, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          quality
        );
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [albums, setAlbums] = useState([]);
  const [currentAlbum, setCurrentAlbum] = useState(null);
  const [images, setImages] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const [isShareMode, setIsShareMode] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newAlbumTitle, setNewAlbumTitle] = useState('');
  const [copied, setCopied] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  // Zoom & gesture state
  const [zoomed, setZoomed] = useState(false);
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);
  const lastTapRef = useRef(0);
  const fileInputRef = useRef(null);
  const thumbRefs = useRef([]);

  const currentImage = images[activeIndex] || null;

  // Read URL params (?album=... & ?view=share)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const albumParam = params.get('album');
    const viewParam = params.get('view');
    if (viewParam === 'share') {
      setIsShareMode(true);
    }
    initApp(albumParam);
  }, []);

  // Keep active thumbnail scrolled into view
  useEffect(() => {
    const el = thumbRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
    setZoomed(false);
  }, [activeIndex, images.length]);

  async function initApp(targetAlbumId) {
    setLoading(true);
    setErrorMsg('');

    const { data: albumList, error } = await supabase
      .from('albums')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      setErrorMsg(`Failed to load albums: ${error.message}`);
      setLoading(false);
      return;
    }

    setAlbums(albumList || []);

    let chosenAlbum = null;
    if (targetAlbumId) {
      chosenAlbum = (albumList || []).find((a) => a.id === targetAlbumId) || null;
      if (!chosenAlbum) {
        const { data: singleAlbum } = await supabase
          .from('albums')
          .select('*')
          .eq('id', targetAlbumId)
          .single();
        chosenAlbum = singleAlbum || null;
      }
    }

    if (!chosenAlbum && albumList && albumList.length > 0) {
      chosenAlbum = albumList[0];
    }

    if (!chosenAlbum) {
      const { data: created, error: createErr } = await supabase
        .from('albums')
        .insert({ title: 'My First Gallery' })
        .select()
        .single();

      if (createErr) {
        setErrorMsg(`Could not create initial album: ${createErr.message}`);
        setLoading(false);
        return;
      }
      chosenAlbum = created;
      setAlbums([created]);
    }

    await selectAlbum(chosenAlbum, false);
    setLoading(false);
  }

  async function selectAlbum(album, updateUrl = true) {
    setCurrentAlbum(album);
    setActiveIndex(0);
    setConfirmDeleteId(null);

    if (updateUrl && album?.id) {
      const url = new URL(window.location.href);
      url.searchParams.set('album', album.id);
      window.history.replaceState({}, '', url);
    }

    const { data: rows, error } = await supabase
      .from('album_images')
      .select('*')
      .eq('album_id', album.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      setErrorMsg(`Failed to load images: ${error.message}`);
      setImages([]);
    } else {
      setImages(rows || []);
    }
  }

  async function handleCreateAlbum(e) {
    e.preventDefault();
    const title = newAlbumTitle.trim() || 'Untitled Album';
    setErrorMsg('');

    const { data, error } = await supabase
      .from('albums')
      .insert({ title })
      .select()
      .single();

    if (error) {
      setErrorMsg(`Error creating album: ${error.message}`);
      return;
    }

    setAlbums((prev) => [data, ...prev]);
    setNewAlbumTitle('');
    setDrawerOpen(false);
    setIsShareMode(false);
    await selectAlbum(data, true);
  }

  async function handleAlbumTitleSave(newTitle) {
    if (!currentAlbum) return;
    const cleaned = newTitle.trim() || 'Untitled Album';
    setCurrentAlbum((prev) => ({ ...prev, title: cleaned }));
    setAlbums((prev) =>
      prev.map((a) => (a.id === currentAlbum.id ? { ...a, title: cleaned } : a))
    );

    const { error } = await supabase
      .from('albums')
      .update({ title: cleaned })
      .eq('id', currentAlbum.id);

    if (error) {
      setErrorMsg(`Failed to rename album: ${error.message}`);
    }
  }

  async function handleFilesSelected(fileList) {
    if (!fileList || fileList.length === 0 || !currentAlbum) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    setUploading(true);
    setErrorMsg('');

    let nextOrder =
      images.length > 0 ? Math.max(...images.map((i) => i.sort_order || 0)) + 1 : 0;

    const insertedRows = [];

    for (let i = 0; i < files.length; i++) {
      setUploadProgress(`Uploading ${i + 1} of ${files.length}...`);
      const processed = await compressImage(files[i]);
      const safeName = processed.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${currentAlbum.id}/${Date.now()}-${i}-${safeName}`;

      const { error: uploadErr } = await supabase.storage
        .from(BUCKET_NAME)
        .upload(storagePath, processed, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadErr) {
        setErrorMsg(`Upload failed for ${files[i].name}: ${uploadErr.message}`);
        continue;
      }

      const { data: urlData } = supabase.storage
        .from(BUCKET_NAME)
        .getPublicUrl(storagePath);

      const defaultTitle = files[i].name.replace(/\.[^/.]+$/, '');

      const { data: dbRow, error: dbErr } = await supabase
        .from('album_images')
        .insert({
          album_id: currentAlbum.id,
          storage_path: storagePath,
          public_url: urlData.publicUrl,
          title: defaultTitle,
          caption: '',
          sort_order: nextOrder++,
        })
        .select()
        .single();

      if (dbErr) {
        setErrorMsg(`Database error saving ${files[i].name}: ${dbErr.message}`);
        continue;
      }

      insertedRows.push(dbRow);
    }

    if (insertedRows.length > 0) {
      const updated = [...images, ...insertedRows];
      setImages(updated);
      setActiveIndex(updated.length - insertedRows.length);
    }

    setUploading(false);
    setUploadProgress('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function handleUpdateMeta(imageId, field, value) {
    setImages((prev) =>
      prev.map((img) => (img.id === imageId ? { ...img, [field]: value } : img))
    );

    const { error } = await supabase
      .from('album_images')
      .update({ [field]: value })
      .eq('id', imageId);

    if (error) {
      setErrorMsg(`Could not save ${field}: ${error.message}`);
    }
  }

  async function handleMoveImage(direction) {
    const targetIdx = activeIndex + direction;
    if (targetIdx < 0 || targetIdx >= images.length) return;

    const reordered = [...images];
    const [moved] = reordered.splice(activeIndex, 1);
    reordered.splice(targetIdx, 0, moved);

    const normalized = reordered.map((item, idx) => ({ ...item, sort_order: idx }));
    setImages(normalized);
    setActiveIndex(targetIdx);

    await Promise.all(
      normalized.map((item) =>
        supabase
          .from('album_images')
          .update({ sort_order: item.sort_order })
          .eq('id', item.id)
      )
    );
  }

  async function handleDeleteImage(image) {
    setErrorMsg('');

    if (image.storage_path) {
      await supabase.storage.from(BUCKET_NAME).remove([image.storage_path]);
    }

    const { error } = await supabase
      .from('album_images')
      .delete()
      .eq('id', image.id);

    if (error) {
      setErrorMsg(`Failed to delete photo: ${error.message}`);
      return;
    }

    const remaining = images.filter((item) => item.id !== image.id);
    setImages(remaining);
    setConfirmDeleteId(null);
    setActiveIndex((prev) => Math.max(0, Math.min(prev, remaining.length - 1)));
  }

  function goPrev() {
    if (images.length === 0) return;
    setActiveIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  }

  function goNext() {
    if (images.length === 0) return;
    setActiveIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  }

  function handleTouchStart(e) {
    if (zoomed || e.touches.length !== 1) return;
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }

  function handleTouchEnd(e) {
    if (zoomed || touchStartX.current === null || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goNext();
      else goPrev();
    }
  }

  function handleImageTap() {
    const now = Date.now();
    if (now - lastTapRef.current < 280) {
      setZoomed((z) => !z);
    }
    lastTapRef.current = now;
  }

  async function handleCopyShareLink() {
    if (!currentAlbum) return;
    const url = new URL(window.location.href);
    url.searchParams.set('album', currentAlbum.id);
    url.searchParams.set('view', 'share');

    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Could not copy link automatically.');
    }
  }

  function toggleShareMode() {
    const nextShare = !isShareMode;
    setIsShareMode(nextShare);
    const url = new URL(window.location.href);
    if (nextShare) {
      url.searchParams.set('view', 'share');
    } else {
      url.searchParams.delete('view');
    }
    window.history.replaceState({}, '', url);
  }

  return (
    <div className="min-h-screen bg-vaultbg text-slate-100 flex flex-col items-center">
      {/* Hidden multi-file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFilesSelected(e.target.files)}
      />

      {/* Top Mobile Bar */}
      <header className="w-full max-w-2xl sticky top-0 z-30 bg-vaultbg/95 backdrop-blur border-b border-vaultborder px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {!isShareMode && (
            <button
              onClick={() => setDrawerOpen(true)}
              aria-label="Open albums"
              className="p-2 rounded-xl bg-vaultcard border border-vaultborder hover:border-sky-400/50 active:scale-95 transition"
            >
              <FolderOpen className="w-4 h-4 text-sky-400" />
            </button>
          )}
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider text-sky-400 font-semibold">
              PixVault
            </div>
            {!isShareMode && currentAlbum ? (
              <input
                type="text"
                value={currentAlbum.title}
                onChange={(e) => handleAlbumTitleSave(e.target.value)}
                aria-label="Album title"
                className="bg-transparent text-sm font-semibold text-white focus:outline-none focus:underline truncate w-full max-w-[180px] sm:max-w-[240px]"
              />
            ) : (
              <div className="text-sm font-semibold text-white truncate">
                {currentAlbum?.title || 'Shared Gallery'}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={toggleShareMode}
            title={isShareMode ? 'Switch to Editor' : 'Switch to Share View'}
            className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-vaultcard border border-vaultborder hover:border-slate-500 flex items-center gap-1.5 active:scale-95 transition"
          >
            {isShareMode ? (
              <>
                <Edit3 className="w-3.5 h-3.5 text-sky-400" />
                <span>Edit</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5 text-slate-300" />
                <span>Preview</span>
              </>
            )}
          </button>

          <button
            onClick={handleCopyShareLink}
            className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 flex items-center gap-1.5 active:scale-95 transition"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Mobile Container */}
      <main className="w-full max-w-2xl flex-1 flex flex-col px-3 py-3 gap-3">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs flex items-start justify-between gap-2">
            <span>{errorMsg}</span>
            <button onClick={() => setErrorMsg('')} aria-label="Dismiss error">
              <X className="w-4 h-4 shrink-0" />
            </button>
          </div>
        )}

        {uploading && (
          <div className="p-3 rounded-xl bg-sky-950/60 border border-sky-500/40 text-sky-200 text-xs font-medium flex items-center gap-2">
            <div className="w-3.5 h-3.5 rounded-full border-2 border-sky-400 border-t-transparent animate-spin" />
            <span>{uploadProgress || 'Uploading images to Supabase...'}</span>
          </div>
        )}

        {loading ? (
          <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
            Loading gallery...
          </div>
        ) : images.length === 0 ? (
          /* Empty Upload Dropzone */
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!isShareMode) handleFilesSelected(e.dataTransfer.files);
            }}
            className="flex-1 min-h-[380px] rounded-2xl border-2 border-dashed border-vaultborder bg-vaultcard/60 flex flex-col items-center justify-center text-center p-6 gap-4"
          >
            <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center">
              <ImageIcon className="w-7 h-7 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {isShareMode ? 'This album has no photos yet' : 'Upload multiple images'}
              </h2>
              <p className="text-xs text-slate-400 mt-1 max-w-xs">
                {isShareMode
                  ? 'Photos added to this album will appear here.'
                  : 'Tap below or drag and drop photos to upload them straight to Supabase Storage.'}
              </p>
            </div>
            {!isShareMode && (
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-semibold flex items-center gap-2 active:scale-95 transition"
              >
                <Upload className="w-4 h-4" />
                <span>Choose Images</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Stage Viewer */}
            <div
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
              className="relative w-full aspect-[4/3] sm:aspect-[16/10] bg-black rounded-2xl border border-vaultborder overflow-hidden flex items-center justify-center select-none"
            >
              <img
                src={currentImage.public_url}
                alt={currentImage.title || `Slide ${activeIndex + 1}`}
                onClick={handleImageTap}
                className={`max-h-full max-w-full object-contain transition-transform duration-200 cursor-zoom-in ${
                  zoomed ? 'scale-[2.2] cursor-zoom-out' : 'scale-100'
                }`}
              />

              {/* Counter Badge */}
              <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur text-xs font-semibold text-white border border-white/10">
                {activeIndex + 1} / {images.length}
              </div>

              {/* Zoom Toggle */}
              <button
                onClick={() => setZoomed((z) => !z)}
                aria-label="Toggle zoom"
                className="absolute top-3 right-3 p-2 rounded-full bg-black/70 backdrop-blur text-white border border-white/10 hover:bg-black/90 active:scale-95 transition"
              >
                {zoomed ? (
                  <ZoomOut className="w-4 h-4 text-sky-400" />
                ) : (
                  <ZoomIn className="w-4 h-4" />
                )}
              </button>

              {/* Floating Prev / Next Arrows */}
              {images.length > 1 && (
                <>
                  <button
                    onClick={goPrev}
                    aria-label="Previous image"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 active:scale-95 transition"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    onClick={goNext}
                    aria-label="Next image"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/65 hover:bg-black/85 text-white border border-white/15 active:scale-95 transition"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            {/* Dedicated Prev / Next + Add Photos Bar */}
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={goPrev}
                disabled={images.length <= 1}
                className="py-2.5 px-3 rounded-xl bg-vaultcard border border-vaultborder hover:border-sky-400/50 disabled:opacity-40 flex items-center justify-center gap-1.5 text-sm font-semibold active:scale-95 transition"
              >
                <ChevronLeft className="w-4 h-4 text-sky-400" />
                <span>Prev</span>
              </button>

              {!isShareMode ? (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl bg-sky-500/15 border border-sky-500/40 hover:bg-sky-500/25 text-sky-300 flex items-center justify-center gap-1.5 text-sm font-semibold active:scale-95 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Photos</span>
                </button>
              ) : (
                <div className="py-2.5 px-3 rounded-xl bg-vaultcard/60 border border-vaultborder text-slate-400 flex items-center justify-center text-xs font-medium">
                  View Only
                </div>
              )}

              <button
                onClick={goNext}
                disabled={images.length <= 1}
                className="py-2.5 px-3 rounded-xl bg-vaultcard border border-vaultborder hover:border-sky-400/50 disabled:opacity-40 flex items-center justify-center gap-1.5 text-sm font-semibold active:scale-95 transition"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4 text-sky-400" />
              </button>
            </div>

            {/* Thumbnail Strip */}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {images.map((img, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={img.id}
                    ref={(el) => (thumbRefs.current[idx] = el)}
                    onClick={() => setActiveIndex(idx)}
                    className={`relative w-16 h-16 shrink-0 rounded-xl overflow-hidden border-2 transition ${
                      isActive
                        ? 'border-sky-400 scale-[1.03]'
                        : 'border-vaultborder opacity-65 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={img.public_url}
                      alt={img.title || `Thumb ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[10px] font-bold text-white">
                      {idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Caption / Metadata Card */}
            <div className="rounded-2xl bg-vaultcard border border-vaultborder p-3.5 space-y-2.5">
              {isShareMode ? (
                <>
                  <h3 className="text-sm font-semibold text-white">
                    {currentImage.title || `Photo ${activeIndex + 1}`}
                  </h3>
                  {currentImage.caption ? (
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {currentImage.caption}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500 italic">No caption added.</p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                      Slide Details
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleMoveImage(-1)}
                        disabled={activeIndex === 0}
                        title="Move left"
                        className="p-1.5 rounded-lg bg-vaultbg border border-vaultborder disabled:opacity-35 hover:border-slate-500"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleMoveImage(1)}
                        disabled={activeIndex === images.length - 1}
                        title="Move right"
                        className="p-1.5 rounded-lg bg-vaultbg border border-vaultborder disabled:opacity-35 hover:border-slate-500"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>

                      {confirmDeleteId === currentImage.id ? (
                        <div className="flex items-center gap-1 ml-1">
                          <button
                            onClick={() => handleDeleteImage(currentImage)}
                            className="px-2 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                          >
                            Confirm
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded-lg bg-vaultbg border border-vaultborder text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(currentImage.id)}
                          title="Delete photo"
                          className="p-1.5 rounded-lg bg-rose-950/50 border border-rose-500/30 text-rose-300 hover:bg-rose-900/60 ml-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <input
                    type="text"
                    value={currentImage.title || ''}
                    onChange={(e) =>
                      handleUpdateMeta(currentImage.id, 'title', e.target.value)
                    }
                    placeholder="Image title..."
                    className="w-full px-3 py-2 rounded-xl bg-vaultbg border border-vaultborder text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />

                  <textarea
                    rows={2}
                    value={currentImage.caption || ''}
                    onChange={(e) =>
                      handleUpdateMeta(currentImage.id, 'caption', e.target.value)
                    }
                    placeholder="Add a caption or note..."
                    className="w-full px-3 py-2 rounded-xl bg-vaultbg border border-vaultborder text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 resize-none"
                  />
                </>
              )}
            </div>
          </>
        )}
      </main>

      {/* Slide-Out Albums Drawer */}
      {drawerOpen && !isShareMode && (
        <div className="fixed inset-0 z-50 flex">
          <div
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <aside className="relative z-10 w-80 max-w-[85vw] bg-vaultcard border-r border-vaultborder h-full p-4 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">Your Albums</h2>
              <button
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg hover:bg-vaultbg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateAlbum} className="flex gap-2">
              <input
                type="text"
                value={newAlbumTitle}
                onChange={(e) => setNewAlbumTitle(e.target.value)}
                placeholder="New album name..."
                className="flex-1 px-3 py-2 rounded-xl bg-vaultbg border border-vaultborder text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                className="px-3 py-2 rounded-xl bg-sky-500 text-slate-950 text-xs font-bold hover:bg-sky-400"
              >
                Create
              </button>
            </form>

            <div className="flex-1 overflow-y-auto space-y-1.5">
              {albums.map((album) => {
                const active = currentAlbum?.id === album.id;
                return (
                  <button
                    key={album.id}
                    onClick={() => {
                      selectAlbum(album, true);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-medium transition truncate ${
                      active
                        ? 'bg-sky-500/20 border border-sky-400/50 text-sky-300'
                        : 'bg-vaultbg/70 border border-transparent hover:border-vaultborder text-slate-200'
                    }`}
                  >
                    {album.title}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
