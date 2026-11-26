frappe.ui.form.on('Quotation Item', {
  item_code: function(frm, cdt, cdn) {
    set_bom_filter(frm, cdt, cdn);
  },
  custom_bom_no: function(frm, cdt, cdn) {
    set_bom_filter(frm, cdt, cdn);
  }
});

frappe.ui.form.on('Quotation', {
  customer: function(frm) {
    // Reapply filter to all existing item rows
    (frm.doc.items || []).forEach(row => {
      set_bom_filter(frm, 'Quotation Item', row.name);
    });
  }
});

function set_bom_filter(frm, cdt, cdn) {
  const row = locals[cdt][cdn];

  frappe.meta.get_docfield('Quotation Item', 'custom_bom_no', frm.doc.name).get_query = function () {
    let filters = {};

    if (row.item_code) {
      filters['item'] = row.item_code;
    }

    if (frm.doc.customer) {
      filters['custom_customer'] = frm.doc.customer;
    }

    return {
      filters: filters
    };
  };
}
