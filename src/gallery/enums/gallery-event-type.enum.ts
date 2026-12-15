export enum GalleryEventType {
  // Primary School Events & Albums
  EVENTS = 'Events',
  CAMPUS = 'Campus',
  SPORTS = 'Sports',
  ACTIVITIES = 'Activities',
  HOSTEL = 'Hostel',
  ARTS = 'Arts',
  CELEBRATION = 'Celebration',
  ACADEMIC = 'Academic',
  ACHIEVEMENTS = 'Achievements',
  COMPETITIONS = 'Competitions',
  EMPOWERMENT = 'Empowerment',
  PARTNERS = 'Partners',
  AWARENESS = 'Awareness',
  GENERAL = 'General',

  // Module / Entity Specific Media
  STUDENT = 'Student',
  STAFF = 'Staff',
  NEWS = 'News',
  PRESS_RELEASE = 'PressRelease',
  SETTINGS = 'Settings',

  // Non-Image File Types
  PDFS = 'PDFs',
  VIDEOS = 'Videos',
  AUDIOS = 'Audios',
  DOCUMENTS = 'Documents',
  OTHERS = 'Others',
}

export const PRIMARY_ALBUM_EVENT_TYPES: readonly GalleryEventType[] = [
  GalleryEventType.EVENTS,
  GalleryEventType.CAMPUS,
  GalleryEventType.SPORTS,
  GalleryEventType.ACTIVITIES,
  GalleryEventType.HOSTEL,
  GalleryEventType.ARTS,
  GalleryEventType.CELEBRATION,
  GalleryEventType.ACADEMIC,
  GalleryEventType.ACHIEVEMENTS,
  GalleryEventType.COMPETITIONS,
  GalleryEventType.EMPOWERMENT,
  GalleryEventType.PARTNERS,
  GalleryEventType.AWARENESS,
  GalleryEventType.GENERAL,
] as const;
