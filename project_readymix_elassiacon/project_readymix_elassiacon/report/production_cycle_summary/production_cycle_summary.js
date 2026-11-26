frappe.query_reports["Production Cycle Summary"] = {
    filters: [
        {
            fieldname: "customer",
            label: "Customer",
            fieldtype: "Link",
            options: "Customer"
        },
        {
            fieldname: "from_date",
            label: "From Date",
            fieldtype: "Date"
        },
        {
            fieldname: "to_date",
            label: "To Date",
            fieldtype: "Date"
        },
        {
            fieldname: "pump",
            label: "Pump",
            fieldtype: "Data"
        },
        {
            fieldname: "structure_type",
            label: "Type",
            fieldtype: "Data"
        },
        {
            fieldname: "mix_type",
            label: "Mix Type",
            fieldtype: "Data"
        },
        {
            fieldname: "item_code",
            label: "Item Code",
            fieldtype: "Link",
            options: "Item"
        }
    ]
};
