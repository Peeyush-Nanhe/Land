/* PlotMap 360 project settings. Edit this file to reuse the viewer for another project.
 * Do not put secret keys here. A Google Maps key (optional) can be entered in the Layers panel instead. */
window.PLOTMAP_CONFIG = {
  projectId: 'plotmap-360',
  name: 'PlotMap 360',
  tagline: 'Residential township · 92 plots',
  brandColor: '#7fd0a4',
  description:
    'Preliminary residential township concept near Amravati (7.15 acres): 92 plots across Small (25×36 ft), ' +
    'Medium (25×40 ft) and Premium (25×50 ft) categories with 12 m internal roads, Central Garden, Playground, ' +
    'Temple + Landscape, Clubhouse, Shops, Visitor Parking and Utilities.',
  disclaimer:
    'Preliminary concept only, not a survey or sanctioned approval drawing. Boundary follows the four GPS corners ' +
    '(EPSG:32643); plot sizes, 12 m roads, open spaces and amenities are illustrative. Prices and statuses are demo data. ' +
    'Verify with a licensed surveyor and the planning authority before relying on any figure.',

  // Parcel corners as seen on screen: A top-left, B top-right, C bottom-right, D bottom-left.
  // Corner A was supplied as 211.007809 and is read as 21.007809 (latitudes cannot exceed 90).
  corners: {
    A: { lat: 21.007809, lng: 77.771785 },
    B: { lat: 21.007483, lng: 77.774107 },
    C: { lat: 21.006387, lng: 77.774038 },
    D: { lat: 21.006684, lng: 77.771829 },
  },

  // Main south entrance on edge CD (bottom of Entry Road 12.0 m). Leave null to default to east edge midpoint.
  entrance: { lat: 21.0065456, lng: 77.7728581, label: 'Main Entry' },

  // WhatsApp number in international format without + or spaces, e.g. '919876543210'.
  whatsappNumber: '',
  // Optional PDF brochure URL. When empty, the Brochure button opens a printable price and availability sheet.
  brochureUrl: '',
  // Optional gallery images: [{ url: 'https://…/entrance.jpg', caption: 'Entrance' }]
  gallery: [],

  ratePerSqft: 500, // default indicative price per sq ft (INR); individual plots can be overridden
  layout: { mode: 'concept', cols: 16, rows: 4, plotWidthFt: 25, plotDepthFt: 50, roadWidthFt: 30, marginFt: 15, crossEvery: 10 },

  // Satellite imagery (XYZ tiles). Esri World Imagery is free for development; confirm its terms before commercial use.
  imagery: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    maxNativeZoom: 18,
  },
  googleMapsKey: '',
};
