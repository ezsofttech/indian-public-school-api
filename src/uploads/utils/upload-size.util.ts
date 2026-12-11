import { BadRequestException } from '@nestjs/common';
import { MulterFile } from '../../common/interfaces/multer.interface';
import { formatBytes } from './media-helper';

export const MAX_PROFILE_IMAGE_SIZE_BYTES = 500 * 1024; // 500 KB
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

const IMAGE_EXTENSION_REGEX = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|tiff?|heic|heif)$/i;
const VIDEO_EXTENSION_REGEX = /\.(mp4|webm|mov|avi|mkv|m4v|wmv|flv|3gp|ogv)$/i;
const STUDENT_OR_STAFF_SEGMENT_REGEX = /(?:^|\/)(?:students?|staff)(?:\/|$)/i;
const DOCUMENTS_SEGMENT_REGEX = /(?:^|\/)documents(?:\/|$)/i;

/**
 * Determines whether the uploaded file is an image.
 * PDFs, videos, and other documents return false so their existing upload flow is unaffected.
 */
export function isImageFile(
  file?: Pick<MulterFile, 'mimetype' | 'originalname'> | null,
): boolean {
  if (!file) return false;

  const mimetype = (file.mimetype || '').toLowerCase().trim();
  const filename = (file.originalname || '').toLowerCase().trim();

  if (mimetype === 'application/pdf' || filename.endsWith('.pdf')) {
    return false;
  }

  if (mimetype.startsWith('image/')) {
    return true;
  }

  if (
    (!mimetype || mimetype === 'application/octet-stream') &&
    IMAGE_EXTENSION_REGEX.test(filename)
  ) {
    return true;
  }

  return false;
}

/**
 * Determines whether the uploaded file is a video.
 */
export function isVideoFile(
  file?: Pick<MulterFile, 'mimetype' | 'originalname'> | null,
): boolean {
  if (!file) return false;

  const mimetype = (file.mimetype || '').toLowerCase().trim();
  const filename = (file.originalname || '').toLowerCase().trim();

  if (mimetype.startsWith('video/')) {
    return true;
  }

  if (
    (!mimetype || mimetype === 'application/octet-stream') &&
    VIDEO_EXTENSION_REGEX.test(filename)
  ) {
    return true;
  }

  return false;
}

/**
 * Determines whether the target URL/folder belongs to Student or Staff profile/avatar uploads.
 * Excludes Documents subdirectories so document scans are not capped at the avatar limit.
 */
export function isStudentOrStaffImageTarget(targetPathOrUrl?: string): boolean {
  if (!targetPathOrUrl || typeof targetPathOrUrl !== 'string') {
    return false;
  }

  const normalized = targetPathOrUrl
    .trim()
    .split(/[?#]/)[0]
    .replace(/\\/g, '/');

  if (!normalized || DOCUMENTS_SEGMENT_REGEX.test(normalized)) {
    return false;
  }

  return STUDENT_OR_STAFF_SEGMENT_REGEX.test(normalized);
}

/**
 * Returns the applicable maximum image byte limit for the given upload target.
 */
export function getImageMaxSizeLimit(targetPathOrUrl?: string): {
  maxBytes: number;
  maxLabel: string;
  isProfileAvatar: boolean;
} {
  const isProfileAvatar = isStudentOrStaffImageTarget(targetPathOrUrl);
  return isProfileAvatar
    ? {
        maxBytes: MAX_PROFILE_IMAGE_SIZE_BYTES,
        maxLabel: '500 KB',
        isProfileAvatar: true,
      }
    : {
        maxBytes: MAX_IMAGE_SIZE_BYTES,
        maxLabel: '5 MB',
        isProfileAvatar: false,
      };
}

/**
 * Enforces image upload size limits:
 * - Student / Staff profile images (avatars): <= 500 KB
 * - All other images: <= 5 MB
 * Non-image files (PDFs, videos, documents) are skipped so existing flows remain intact.
 */
export function validateImageFileSize(
  file: MulterFile,
  targetPathOrUrl?: string,
): void {
  if (!file || !file.buffer || !isImageFile(file)) {
    return;
  }

  const fileSize = file.buffer.length;
  const { maxBytes, maxLabel, isProfileAvatar } =
    getImageMaxSizeLimit(targetPathOrUrl);

  if (fileSize > maxBytes) {
    const contextSuffix = isProfileAvatar
      ? ' for Student/Staff profile images'
      : '';
    throw new BadRequestException(
      `Image size (${formatBytes(fileSize)}) exceeds the maximum allowed limit of ${maxLabel}${contextSuffix}.`,
    );
  }
}

/**
 * Enforces video upload size limit (<= 50 MB).
 */
export function validateVideoFileSize(file: MulterFile): void {
  if (!file || !file.buffer || !isVideoFile(file)) {
    return;
  }

  const fileSize = file.buffer.length;
  if (fileSize > MAX_VIDEO_SIZE_BYTES) {
    throw new BadRequestException(
      `Video size (${formatBytes(fileSize)}) exceeds the maximum allowed limit of 50 MB.`,
    );
  }
}

/**
 * Enforces upload size limits across images and videos:
 * - Student / Staff profile images (avatars): <= 500 KB
 * - All other images: <= 5 MB
 * - Videos: <= 50 MB
 * Non-media documents (PDFs, Office docs, etc.) are skipped so existing flows remain intact.
 */
export function validateUploadFileSize(
  file: MulterFile,
  targetPathOrUrl?: string,
): void {
  validateImageFileSize(file, targetPathOrUrl);
  validateVideoFileSize(file);
}
