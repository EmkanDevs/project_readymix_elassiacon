// =====================================================
// Production Cycle Client Script (consolidated)
// =====================================================

frappe.ui.form.on("Production Cycle", {
    refresh: function(frm) {
        // --- Show Production Plan button if doc is submitted and material validation is fine ---
        if (frm.doc.docstatus === 1) {
            check_material_status_and_add_button(frm);
        }

        // --- Show Trip Tickets button if doc is submitted and still has remaining qty ---
        if (frm.doc.docstatus === 1 && frm.doc.remaining_quantity > 0) {
            frm.add_custom_button(__("Create Trip Tickets"), function() {
                if (frm.doc.docstatus === 2) {
                    frappe.msgprint(__("Cannot create Trip Tickets for a cancelled Production Cycle"));
                    return;
                }
                if (frm.doc.status === "Completed") {
                    frappe.msgprint(__("Cannot create Trip Tickets for a completed Production Cycle"));
                    return;
                }
                show_multi_trip_dialog(frm);
            }).addClass("btn-primary");
        }

        // --- Update stock availability & show material request button if shortage exists ---
        update_stock_availability(frm).then(() => {
            update_item_statuses(frm);
            if (frm.doc.allow_shortage !== 1) {
                show_material_request_button(frm);
            }
        });

        // --- Alternate plan creation if material status explicitly set to Available ---
        if (frm.doc.docstatus === 1 && frm.doc.material_status === "Available") {
            frm.add_custom_button(__("Create Production Plan"), function() {
                create_production_plan(frm);
            }).addClass("btn-primary");
        }
    },

    // Trigger stock + status updates when material_validation child table changes
    material_validation_add: function(frm, cdt, cdn) {
        update_row_stock(frm, cdt, cdn).then(() => {
            update_row_status(frm, cdt, cdn);
            if (frm.doc.allow_shortage !== 1) {
                show_material_request_button(frm);
            }
        });
    },
    material_validation_qty: function(frm, cdt, cdn) {
        update_row_stock(frm, cdt, cdn).then(() => {
            update_row_status(frm, cdt, cdn);
            if (frm.doc.allow_shortage !== 1) {
                show_material_request_button(frm);
            }
        });
    },
    allow_shortage: function(frm) {
        check_material_status_and_add_button(frm);
    }
});

// =====================================================
// PRODUCTION PLAN CREATION
// =====================================================

function check_material_status_and_add_button(frm) {
    frm.remove_custom_button(__("Create Production Plan"));

    if (frm.doc.material_validation && frm.doc.material_validation.length > 0) {
        const all_available = frm.doc.material_validation.every(row => row.status === "Available");

        if (all_available || frm.doc.allow_shortage === 1) {
            frm.add_custom_button(__("Create Production Plan"), function() {
                create_production_plan(frm);
            }).addClass("btn-primary");
        }
    }
}

function create_production_plan(frm) {
    // If shortage not allowed, confirm first
    if (frm.doc.allow_shortage !== 1) {
        const has_shortage = frm.doc.material_validation.some(row => row.status === "Shortage");
        if (has_shortage) {
            frappe.confirm(
                __('Some materials are not available. Are you sure you want to create the Production Plan?'),
                () => { get_bom_and_create_plan(frm); },
                () => {}
            );
            return;
        }
    }
    get_bom_and_create_plan(frm);
}

function get_bom_and_create_plan(frm) {
    frappe.call({
        method: "frappe.client.get_value",
        args: {
            doctype: "BOM",
            filters: { item: frm.doc.item_code, is_active: 1, is_default: 1 },
            fieldname: ["name"]
        },
        callback: function(r) {
            if (r.message && r.message.name) {
                proceed_with_production_plan(frm, r.message.name);
            } else {
                frappe.msgprint(__("No active BOM found for item {0}", [frm.doc.item_code]));
            }
        }
    });
}

function proceed_with_production_plan(frm, bom_no) {
    frappe.call({
        method: "frappe.client.get_value",
        args: {
            doctype: "Item",
            fieldname: ["stock_uom"],
            filters: { name: frm.doc.item_code }
        },
        callback: function(r) {
            if (r.message && r.message.stock_uom) {
                const uom = r.message.stock_uom;

                const production_plan = {
                    doctype: "Production Plan",
                    custom_trip_cycle_p: frm.doc.name,
                    custom_concrete_grade: frm.doc.item_code,
                    company: frm.doc.company,
                    get_items_from: "Sales Order",
                    sales_order: frm.doc.sales_order,
                    posting_date: frappe.datetime.nowdate(),
                    planned_start_date: frm.doc.delivery_date,
                    po_items: [{
                        item_code: frm.doc.item_code,
                        bom_no: bom_no,
                        planned_qty: frm.doc.total_quantity,
                        planned_start_date: frm.doc.delivery_date,
                        uom: uom,
                        stock_uom: uom
                    }]
                };

                frappe.call({
                    method: "frappe.client.insert",
                    args: { doc: production_plan },
                    callback: function(r) {
                        if (r.message) {
                            frappe.show_alert(__("Production Plan {0} created", [r.message.name]));
                            frappe.set_route("Form", "Production Plan", r.message.name);
                            frm.reload_doc();
                        } else {
                            frappe.msgprint(__("Failed to create Production Plan"));
                        }
                    },
                    freeze: true,
                    freeze_message: __("Creating Production Plan")
                });
            } else {
                frappe.msgprint(__("Could not determine UOM for item {0}", [frm.doc.item_code]));
            }
        }
    });
}

// =====================================================
// TRIP TICKET CREATION
// =====================================================

function create_multi_trip_tickets(frm, entries) {
    const remaining_qty = frm.doc.remaining_quantity;
    let total_qty = 0;

    entries.forEach(entry => {
        if (!entry.vehicle || !entry.driver || !entry.quantity) {
            frappe.throw(__("All fields are required for each trip ticket"));
        }
        total_qty += parseFloat(entry.quantity);
    });

    if (total_qty > remaining_qty) {
        frappe.throw(__("Total quantity ({0}) exceeds remaining quantity ({1})", [total_qty, remaining_qty]));
    }

    let created_tickets = [];
    let errors = 0;

    function create_next_ticket(index) {
        if (index >= entries.length) {
            update_trip_cycle(frm, total_qty, created_tickets, errors);
            return;
        }

        const entry = entries[index];
        frappe.call({
            method: "frappe.client.insert",
            args: {
                doc: {
                    doctype: "Trip Ticket",
                    sales_order: frm.doc.sales_order,
                    customer: frm.doc.customer,
                    trip_cycle: frm.doc.name,
                    vehicle: entry.vehicle,
                    driver: entry.driver,
                    trip_loading: entry.quantity,
                    status: "Draft"
                }
            },
            callback: function(r) {
                if (r.message) {
                    created_tickets.push({
                        name: r.message.name,
                        vehicle: entry.vehicle,
                        driver: entry.driver,
                        quantity: entry.quantity
                    });
                } else {
                    errors++;
                }
                create_next_ticket(index + 1);
            },
            freeze: true,
            freeze_message: __("Creating Trip Ticket {0} of {1}", [index+1, entries.length])
        });
    }

    create_next_ticket(0);
}

function update_trip_cycle(frm, total_qty, created_tickets, errors) {
    frappe.call({
        method: "frappe.client.get_value",
        args: { doctype: "Production Cycle", fieldname: ["docstatus", "remaining_quantity"], filters: { name: frm.doc.name } },
        callback: function(response) {
            const docstatus = response.message.docstatus;
            const current_remaining = response.message.remaining_quantity;

            if (docstatus === 2 || current_remaining < total_qty) {
                frappe.msgprint(__("Production Cycle invalid or insufficient qty"));
                show_summary(created_tickets, errors);
                frm.reload_doc();
                return;
            }

            frappe.call({
                method: "frappe.client.set_value",
                args: {
                    doctype: "Production Cycle",
                    name: frm.doc.name,
                    fieldname: { remaining_quantity: current_remaining - total_qty }
                },
                callback: function() {
                    show_summary(created_tickets, errors);
                    frm.reload_doc();
                }
            });
        }
    });
}

function show_multi_trip_dialog(frm) {
    const remaining_qty = frm.doc.remaining_quantity;

    let dialog = new frappe.ui.Dialog({
        title: __('Create Multiple Trip Tickets'),
        fields: [
            { label: __('Remaining Loading'), fieldname: 'remaining_loading', fieldtype: 'Float', read_only: 1, default: remaining_qty },
            {
                label: __('Trip Ticket Entries'),
                fieldname: 'trip_entries',
                fieldtype: 'Table',
                fields: [
                    { label: __('Vehicle'), fieldname: 'vehicle', fieldtype: 'Link', options: 'Vehicle', reqd: 1, in_list_view: 1 },
                    { label: __('Driver'), fieldname: 'driver', fieldtype: 'Link', options: 'Driver', reqd: 1, in_list_view: 1 },
                    { label: __('Quantity'), fieldname: 'quantity', fieldtype: 'Float', reqd: 1, in_list_view: 1 }
                ],
                data: [{}]
            },
            { label: __('Total Allocated Quantity'), fieldname: 'total_qty', fieldtype: 'Float', read_only: 1, default: 0 },
            { label: __('Remaining After Allocation'), fieldname: 'remaining_after', fieldtype: 'Float', read_only: 1, default: remaining_qty }
        ],
        primary_action_label: __('Create Tickets'),
        primary_action(values) {
            create_multi_trip_tickets(frm, values.trip_entries);
            dialog.hide();
        }
    });

    dialog.show();
}

function show_summary(created_tickets, errors) {
    let msg = __("<b>Created {0} Trip Tickets:</b><br>", [created_tickets.length]);
    created_tickets.forEach(ticket => {
        msg += __("- {0} (Vehicle: {1}, Driver: {2}, Qty: {3})<br>", [
            ticket.name, ticket.vehicle, ticket.driver, ticket.quantity
        ]);
    });
    if (errors > 0) {
        msg += __("<br>{0} tickets failed to create", [errors]);
    }
    frappe.msgprint({ title: __('Trip Ticket Summary'), indicator: errors > 0 ? 'orange' : 'green', message: msg });
    if (created_tickets.length > 0) {
        frappe.set_route("Form", "Trip Ticket", created_tickets[0].name);
    }
}

// =====================================================
// MATERIAL REQUEST CREATION (for shortages)
// =====================================================

function show_material_request_button(frm) {
    frm.remove_custom_button(__("Create Material Request"));
    if (!frm.doc.material_validation || frm.doc.material_validation.length === 0) return;

    const has_shortage = frm.doc.material_validation.some(row => row.status === "Shortage");
    if (has_shortage) {
        frm.add_custom_button(__("Create Material Request"), function() {
            create_material_request_for_shortages(frm);
        }).addClass("btn-primary");
    }
}

function update_stock_availability(frm) {
    if (!frm.doc.material_validation || frm.doc.material_validation.length === 0) {
        return Promise.resolve();
    }
    const promises = frm.doc.material_validation.map(row => update_row_stock(frm, row.doctype, row.name));
    return Promise.all(promises);
}

function update_row_stock(frm, cdt, cdn) {
    return new Promise(resolve => {
        const row = frappe.get_doc(cdt, cdn);
        const warehouse = row.warehouse || frm.doc.warehouse || "Raw MA - SEC";
        if (!row.item_code) {
            frappe.model.set_value(cdt, cdn, "available_qty", 0);
            resolve(); return;
        }
        frappe.call({
            method: "erpnext.stock.get_item_details.get_bin_details",
            args: { item_code: row.item_code, warehouse: warehouse, company: frm.doc.company },
            callback: function(r) {
                frappe.model.set_value(cdt, cdn, "available_qty", r.message ? flt(r.message.actual_qty || 0) : 0);
                resolve();
            },
            error: function() {
                frappe.model.set_value(cdt, cdn, "available_qty", 0);
                resolve();
            }
        });
    });
}

function update_item_statuses(frm) {
    if (!frm.doc.material_validation || frm.doc.material_validation.length === 0) return;
    frm.doc.material_validation.forEach(row => {
        const status = row.available_qty >= row.required_qty ? "Available" : "Shortage";
        frappe.model.set_value(row.doctype, row.name, "status", status);
    });
}

function update_row_status(frm, cdt, cdn) {
    const row = frappe.get_doc(cdt, cdn);
    const status = row.available_qty >= row.required_qty ? "Available" : "Shortage";
    frappe.model.set_value(cdt, cdn, "status", status);
}

function create_material_request_for_shortages(frm) {
    const missing_items = (frm.doc.material_validation || [])
        .filter(row => row.status === "Shortage")
        .map(row => ({ item_code: row.item_code, item_name: row.item_name, missing_qty: row.required_qty - row.available_qty }));

    if (missing_items.length === 0) return;

    frappe.call({
        method: "frappe.client.insert",
        args: {
            doc: {
                doctype: "Material Request",
                material_request_type: "Purchase",
                transaction_date: frappe.datetime.nowdate(),
                schedule_date: frappe.datetime.add_days(frappe.datetime.nowdate(), 1),
                items: missing_items.map(item => ({
                    item_code: item.item_code,
                    item_name: item.item_name,
                    qty: item.missing_qty,
                    warehouse: "Raw MA - SEC",
                    schedule_date: frappe.datetime.add_days(frappe.datetime.nowdate(), 1)
                })),
                company: frm.doc.company
            }
        },
        callback: function(r) {
            if (r.message) {
                frappe.show_alert(__("Created Material Request {0}", [r.message.name]));
                frm.doc.material_validation.forEach(row => {
                    if (row.status === "Shortage") {
                        frappe.model.set_value(row.doctype, row.name, "status", "Requested");
                    }
                });
                frm.refresh();
            } else {
                frappe.msgprint(__("Failed to create Material Request"));
            }
        },
        freeze: true,
        freeze_message: __("Creating Material Request")
    });
}

