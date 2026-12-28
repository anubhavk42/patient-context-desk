// Invented patients. Not for clinical use. One object per datapack.
export const DATAPACKS = {
 "clinical": {
  "P01": {
   "name": "Kamla Verma",
   "age": 68,
   "sex": "F",
   "condition": "Atrial fibrillation",
   "allergy": "No known allergies",
   "lab": "INR 2.4",
   "lastVisit": "02 December 2026"
  },
  "P02": {
   "name": "Rajiv Menon",
   "age": 57,
   "sex": "M",
   "condition": "High cholesterol",
   "allergy": "No known allergies",
   "lab": "Liver tests normal",
   "lastVisit": "03 December 2026"
  },
  "P03": {
   "name": "Harish Gill",
   "age": 61,
   "sex": "M",
   "condition": "Stable angina",
   "allergy": "No known allergies",
   "lab": "Blood pressure 128/78",
   "lastVisit": "04 December 2026"
  },
  "P04": {
   "name": "Sunita Das",
   "age": 52,
   "sex": "F",
   "condition": "Rheumatoid arthritis",
   "allergy": "No known allergies",
   "lab": "Full blood count normal",
   "lastVisit": "05 December 2026"
  },
  "P05": {
   "name": "Abdul Rahman",
   "age": 66,
   "sex": "M",
   "condition": "High blood pressure",
   "allergy": "No known allergies",
   "lab": "Potassium 4.6 mmol/L, eGFR 68",
   "lastVisit": "06 December 2026"
  },
  "P06": {
   "name": "Meera Iyer",
   "age": 34,
   "sex": "F",
   "condition": "Hay fever",
   "allergy": "Penicillin: rash and facial swelling",
   "lab": "None",
   "lastVisit": "07 December 2026"
  },
  "P07": {
   "name": "Joseph Fernandes",
   "age": 45,
   "sex": "M",
   "condition": "Recurring back pain",
   "allergy": "No known allergies",
   "lab": "Liver tests normal",
   "lastVisit": "08 December 2026"
  },
  "P08": {
   "name": "Lata Bhatt",
   "age": 71,
   "sex": "F",
   "condition": "Type 2 diabetes",
   "allergy": "No known allergies",
   "lab": "eGFR 58",
   "lastVisit": "09 December 2026"
  },
  "P09": {
   "name": "Imran Sheikh",
   "age": 29,
   "sex": "M",
   "condition": "None",
   "allergy": null,
   "lab": "None",
   "lastVisit": "10 December 2026"
  },
  "P10": {
   "name": "Nisha Rao",
   "age": 48,
   "sex": "F",
   "condition": "High blood pressure",
   "allergy": "No known allergies",
   "lab": "Blood pressure 152/94",
   "lastVisit": "11 December 2026"
  }
 },
 "pharmacy": {
  "P01": {
   "name": "Kamla Verma",
   "allergy": "No known allergies",
   "medicines": [
    "Warfarin 3 mg once daily"
   ]
  },
  "P02": {
   "name": "Rajiv Menon",
   "allergy": "No known allergies",
   "medicines": [
    "Simvastatin 20 mg at night"
   ]
  },
  "P03": {
   "name": "Harish Gill",
   "allergy": "No known allergies",
   "medicines": [
    "Isosorbide mononitrate 20 mg twice daily"
   ]
  },
  "P04": {
   "name": "Sunita Das",
   "allergy": "No known allergies",
   "medicines": [
    "Methotrexate 10 mg once weekly",
    "Folic acid 5 mg once weekly, on a different day"
   ]
  },
  "P05": {
   "name": "Abdul Rahman",
   "allergy": "No known allergies",
   "medicines": [
    "Ramipril 5 mg once daily"
   ]
  },
  "P06": {
   "name": "Meera Iyer",
   "allergy": "Penicillin: rash and facial swelling",
   "medicines": []
  },
  "P07": {
   "name": "Joseph Fernandes",
   "allergy": "No known allergies",
   "medicines": [
    "Paracetamol 1 g four times daily"
   ]
  },
  "P08": {
   "name": "Lata Bhatt",
   "allergy": "No known allergies",
   "medicines": [
    "Metformin 500 mg twice daily"
   ]
  },
  "P09": {
   "name": "Imran Sheikh",
   "allergy": null,
   "medicines": []
  },
  "P10": {
   "name": "Nisha Rao",
   "allergy": "No known allergies",
   "medicines": []
  }
 },
 "billing": {
  "P01": {
   "name": "Kamla Verma",
   "invoice": "INV-1001",
   "date": "02 December 2026",
   "items": [
    [
     "Consultation",
     500
    ],
    [
     "Pharmacy items",
     120
    ],
    [
     "Laboratory services",
     0
    ]
   ],
   "total": 620,
   "status": "Due"
  },
  "P02": {
   "name": "Rajiv Menon",
   "invoice": "INV-1002",
   "date": "03 December 2026",
   "items": [
    [
     "Consultation",
     550
    ],
    [
     "Pharmacy items",
     155
    ],
    [
     "Laboratory services",
     300
    ]
   ],
   "total": 1005,
   "status": "Paid"
  },
  "P03": {
   "name": "Harish Gill",
   "invoice": "INV-1003",
   "date": "04 December 2026",
   "items": [
    [
     "Consultation",
     600
    ],
    [
     "Pharmacy items",
     190
    ],
    [
     "Laboratory services",
     0
    ]
   ],
   "total": 790,
   "status": "Paid"
  },
  "P04": {
   "name": "Sunita Das",
   "invoice": "INV-1004",
   "date": "05 December 2026",
   "items": [
    [
     "Consultation",
     650
    ],
    [
     "Pharmacy items",
     225
    ],
    [
     "Laboratory services",
     300
    ]
   ],
   "total": 1175,
   "status": "Due"
  },
  "P05": {
   "name": "Abdul Rahman",
   "invoice": "INV-1005",
   "date": "06 December 2026",
   "items": [
    [
     "Consultation",
     500
    ],
    [
     "Pharmacy items",
     260
    ],
    [
     "Laboratory services",
     0
    ]
   ],
   "total": 760,
   "status": "Paid"
  },
  "P06": {
   "name": "Meera Iyer",
   "invoice": "INV-1006",
   "date": "07 December 2026",
   "items": [
    [
     "Consultation",
     550
    ],
    [
     "Pharmacy items",
     295
    ],
    [
     "Laboratory services",
     300
    ]
   ],
   "total": 1145,
   "status": "Paid"
  },
  "P07": {
   "name": "Joseph Fernandes",
   "invoice": "INV-1007",
   "date": "08 December 2026",
   "items": [
    [
     "Consultation",
     600
    ],
    [
     "Pharmacy items",
     330
    ],
    [
     "Laboratory services",
     0
    ]
   ],
   "total": 930,
   "status": "Due"
  },
  "P08": {
   "name": "Lata Bhatt",
   "invoice": "INV-1008",
   "date": "09 December 2026",
   "items": [
    [
     "Consultation",
     650
    ],
    [
     "Pharmacy items",
     365
    ],
    [
     "Laboratory services",
     300
    ]
   ],
   "total": 1315,
   "status": "Paid"
  },
  "P09": {
   "name": "Imran Sheikh",
   "invoice": "INV-1009",
   "date": "10 December 2026",
   "items": [
    [
     "Consultation",
     500
    ],
    [
     "Pharmacy items",
     400
    ],
    [
     "Laboratory services",
     0
    ]
   ],
   "total": 900,
   "status": "Paid"
  },
  "P10": {
   "name": "Nisha Rao",
   "invoice": "INV-1010",
   "date": "11 December 2026",
   "items": [
    [
     "Consultation",
     550
    ],
    [
     "Pharmacy items",
     435
    ],
    [
     "Laboratory services",
     300
    ]
   ],
   "total": 1285,
   "status": "Due"
  }
 }
};
