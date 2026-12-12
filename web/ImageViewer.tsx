import './image-viewer.css';
import React, { useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.js';

type Picture = { src: string; name: string };
export function savedPictures(chatId: string, images: { id: string }[]) {
  return images.map(({ id }, i) => ({
    src: `/api/conversations/${chatId}/images/${id}`,
    name: `Attached image ${i + 1}`,
  }));
}
export function PictureButton({
  pictures,
  index,
  children,
}: {
  pictures: Picture[];
  index: number;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const picture = pictures[index]!;
  return (
    <>
      <button
        type="button"
        className={children ? 'panel-file panel-image' : 'picture-button'}
        onClick={() => setOpen(true)}
        aria-label={`Preview ${picture.name}`}
      >
        {children || <img src={picture.src} alt={picture.name} loading="lazy" />}
      </button>
      {open &&
        createPortal(
          <ImageViewer pictures={pictures} start={index} close={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}
function ImageViewer({
  pictures,
  start,
  close,
}: {
  pictures: Picture[];
  start: number;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  const [zoom, setZoom] = useState(false);
  const picture = pictures[index] || pictures[0]!;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function move(delta: number) {
    setZoom(false);
    setIndex((i) => (i + delta + pictures.length) % pictures.length);
  }
  return (
    <dialog
      ref={dialog}
      className="image-viewer"
      aria-label="Image preview"
      onClose={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'ArrowLeft') move(-1);
        if (e.key === 'ArrowRight') move(1);
      }}
    >
      <div className="viewer-bar">
        <span>{picture.name}</span>
        {pictures.length > 1 && (
          <>
            <button type="button" aria-label="Previous image" onClick={() => move(-1)}>
              <Icon name="left" />
            </button>
            {index + 1} / {pictures.length}
            <button type="button" aria-label="Next image" onClick={() => move(1)}>
              <Icon name="right" />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Zoom image"
          aria-pressed={zoom}
          onClick={() => setZoom(!zoom)}
        >
          <Icon name={zoom ? 'narrow' : 'zoom'} />
        </button>
        <a href={picture.src} download={picture.name} aria-label="Download image">
          <Icon name="download" />
        </a>
        <button
          type="button"
          aria-label="Close image preview"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" size={21} />
        </button>
      </div>
      <div
        key={picture.src}
        className={'viewer-stage' + (zoom ? ' zoomed' : '')}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <img alt={picture.name} src={picture.src} onClick={() => setZoom(!zoom)} />
      </div>
    </dialog>
  );
}
